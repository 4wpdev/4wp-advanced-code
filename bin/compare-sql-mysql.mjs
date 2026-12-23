#!/usr/bin/env node
/**
 * Compare the SQL Terminal engine with a real MySQL 8 server.
 *
 *   MYSQL=/path/to/mysql SOCKET=/tmp/mysql.sock node bin/compare-sql-mysql.mjs [filter]
 *
 * Use an EMPTY, separate server: the script drops and creates databases "wordpress", "wordpress_1"…
 * Cases: bin/sql-cases.sql. Results, error codes and (for "-- plan") EXPLAIN are compared.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadEngine } from './sql-engine-loader.mjs';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
const { Database, source } = await loadEngine( root );
const { MYSQL = 'mysql', SOCKET } = process.env;
if ( ! SOCKET ) {
	console.error( 'Set SOCKET to the socket of a separate test server.' );
	process.exit( 2 );
}
const filter = process.argv[ 2 ];

function mysql( sql, db ) {
	const args = [ '--no-defaults', '-uroot', '-S', SOCKET, '-B', '--default-character-set=utf8mb4' ];
	return new Promise( ( done ) => {
		const child = execFile( MYSQL, db ? [ ...args, db ] : args, { maxBuffer: 1 << 28 }, ( err, out, stderr ) => {
			const code = /ERROR (\d+)/.exec( stderr );
			if ( err && ! code ) {
				console.error( stderr );
				process.exit( 2 );
			}
			done( { code: code ? Number( code[ 1 ] ) : 0, error: stderr.trim(), out } );
		} );
		child.stdin.end( sql );
	} );
}

const quote = ( v ) => ( v === null ? 'NULL' : typeof v === 'string' ? `'${ v.replace( /[\\']/g, '\\$&' ) }'` : String( v ) );
const relax = "SET SESSION sql_mode = REPLACE(REPLACE(@@sql_mode, 'NO_ZERO_DATE', ''), 'NO_ZERO_IN_DATE', '');";
const clock = ( db ) => `${ relax } SET collation_connection = utf8mb4_unicode_520_ci; SET time_zone = '+00:00', timestamp = ${ Date.parse( `${ db.now.replace( ' ', 'T' ) }Z` ) / 1000 };\n`;

async function load( db, only = '' ) {
	let sql = `${ relax } DROP DATABASE IF EXISTS ${ db.name }; CREATE DATABASE ${ db.name } CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_520_ci; USE ${ db.name };\n${ source.sql }\n`;
	db.tables.forEach( ( t ) => {
		if ( only && ! only.includes( t.name ) ) {
			return;
		}
		for ( let i = 0; i < t.rows.length; i += 500 ) {
			sql += `INSERT INTO ${ t.name } VALUES ${ t.rows.slice( i, i + 500 ).map( ( row ) => `(${ row.map( quote ).join( ',' ) })` ).join( ',' ) };\n`;
		}
		sql += `ANALYZE TABLE ${ t.name };\n`;
	} );
	const r = await mysql( sql, null );
	if ( r.code ) {
		console.error( r.error );
		process.exit( 2 );
	}
}

const unescape = ( v ) => v.replace( /\\([nt0\\])/g, ( m, ch ) => ( { n: '\n', t: '\t', 0: '\0', '\\': '\\' }[ ch ] ) );
const parse = ( out ) => out.split( '\n' ).slice( 0, -1 ).map( ( line ) => line.split( '\t' ).map( unescape ) );
const same = ( a, b ) => a === b || ( a !== '' && b !== '' && ! Number.isNaN( +a ) && ! Number.isNaN( +b ) && Math.abs( a - b ) <= 1e-9 * Math.max( 1, Math.abs( a ) ) && /[.e]/.test( a + b ) && ( a.split( '.' )[ 1 ] || '' ).length !== 8 );

const cases = fs
	.readFileSync( path.join( root, 'bin/sql-cases.sql' ), 'utf8' )
	.split( /\n\s*\n/ )
	.map( ( block ) => ( { flags: ( /^-- ((?:plan|ordered|error|change)(?: \w+)*)$/m.exec( block ) || [ '', '' ] )[ 1 ].split( ' ' ), sql: block.replace( /^-- .*\n?/gm, '' ).trim() } ) )
	.filter( ( c ) => c.sql && ( ! filter || c.sql.includes( filter ) ) );

const fresh = ( name = 'wordpress' ) => new Database( { ...source, data: { ...source.data, name } } );
const shared = fresh();
let bad = 0;
let plans = 0;
let planDiff = 0;

async function check( c, name = 'wordpress' ) {
	const problems = [];
	const change = c.flags.includes( 'change' );
	const db = change ? fresh( name ) : shared;
	const parts = c.sql.split( /;\s*(?=[A-Z])/ );
	const last = parts[ parts.length - 1 ].replace( /;$/, '' );
	const r = await mysql( clock( db ) + ( change ? parts.slice( 0, -1 ).map( ( x ) => `${ x };\n` ).join( '' ) : '' ) + `SELECT '@@';\n${ last };`, name );
	const mine = db.run( c.sql );
	const result = mine[ mine.length - 1 ];
	if ( result.kind === 'error' || r.code ) {
		if ( ( result.code || 0 ) !== r.code ) {
			problems.push( `error: mine ${ result.code } ${ result.message || '' } | MySQL ${ r.error || 'no error' }` );
		} else if ( process.env.VERBOSE || r.error.replace( /^ERROR \d+ \(\w+\) at line \d+: /, '' ) !== result.message ) {
			problems.push( `text: mine "${ result.message }" | MySQL "${ r.error }"` );
		}
	} else {
		const [ head = [], ...rows ] = parse( r.out.slice( r.out.indexOf( '@@\n@@\n' ) + 6 ) );
		const my = result.rows.map( ( row ) => row.map( ( v ) => ( v === null ? 'NULL' : v ) ) );
		if ( rows.length && head.join() !== result.columns.join() ) {
			problems.push( `columns: ${ result.columns } | ${ head }` );
		}
		const key = ( x ) => x.map( ( row ) => row.map( ( v ) => v.toLowerCase() ).join( '\t' ) );
		let a = key( my );
		let b = key( rows );
		if ( ! c.flags.includes( 'ordered' ) ) {
			a = a.sort();
			b = b.sort();
		}
		const at = a.length !== b.length ? Math.min( a.length, b.length ) : a.findIndex( ( row, i ) => row !== b[ i ] && ! row.split( '\t' ).every( ( v, k ) => same( v, b[ i ].split( '\t' )[ k ] ?? '' ) ) );
		if ( at >= 0 ) {
			problems.push( `rows: ${ a.length } | ${ b.length }; first difference\n      mine  ${ a[ at ]?.slice( 0, 300 ) }\n      MySQL ${ b[ at ]?.slice( 0, 300 ) }` );
		}
	}
	if ( c.flags.includes( 'plan' ) ) {
		plans++;
		const e = await mysql( `${ clock( db ) }EXPLAIN ${ last };`, name );
		const [ , ...theirs ] = parse( e.out );
		const plan = db.run( `EXPLAIN ${ last }` )[ 0 ];
		const ours = ( plan.rows || [ Array( 12 ).fill( plan.message ) ] ).map( ( row ) => row.map( ( v ) => v ?? 'NULL' ) );
		const pick = ( row ) => [ 2, 4, 6, 7, 8, 11 ].map( ( i ) => row[ i ] ).join( ' | ' );
		if ( ours.map( pick ).join( '\n' ) !== theirs.map( pick ).join( '\n' ) ) {
			planDiff++;
			problems.push( `plan:\n      mine  ${ ours.map( ( x ) => `${ pick( x ) }  [${ x[ 9 ] } ${ x[ 10 ] }]` ).join( '\n            ' ) }\n      MySQL ${ theirs.map( ( x ) => `${ pick( x ) }  [${ x[ 9 ] } ${ x[ 10 ] }]` ).join( '\n            ' ) }` );
		}
	}
	if ( problems.length ) {
		bad++;
		console.log( `DIFF ${ c.sql.replace( /\s+/g, ' ' ).slice( 0, 150 ) }` );
		problems.forEach( ( p ) => console.log( `   ${ p }` ) );
	}
}

const readers = cases.filter( ( c ) => ! c.flags.includes( 'change' ) );
const changers = cases.filter( ( c ) => c.flags.includes( 'change' ) );

async function worker( name ) {
	while ( changers.length ) {
		const c = changers.shift();
		await load( fresh( name ), c.sql );
		await check( c, name );
	}
}

// Changes run in their own databases, so they do not disturb the readers.
await Promise.all( [
	( async () => {
		await load( shared );
		await Promise.all( [ 1, 2, 3, 4 ].map( async () => {
			while ( readers.length ) {
				await check( readers.shift() );
			}
		} ) );
	} )(),
	...[ 1, 2, 3 ].map( ( n ) => worker( `wordpress_${ n }` ) ),
] );
console.log( `\n${ cases.length } cases, ${ cases.length - bad } the same, ${ bad } different (plans: ${ plans - planDiff } of ${ plans } the same).` );
process.exit( 0 );
