#!/usr/bin/env node
/**
 * Verify SQL Terminal profiles without a browser.
 *
 *   npm run check:sql                                  all bundled profiles
 *   npm run check:sql -- path/to/profile.json
 *
 * For every step with `check`: the solution must pass, the starter must NOT pass.
 * Exit code 1 when something fails.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEngine } from './sql-engine-loader.mjs';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
const dir = path.join( root, 'assets/data/sql/profiles' );
const files = process.argv.length > 2 ? process.argv.slice( 2 ) : fs.readdirSync( dir ).filter( ( f ) => ! f.startsWith( '_' ) ).map( ( f ) => path.join( dir, f ) );
let failed = 0;

for ( const file of files ) {
	const profile = JSON.parse( fs.readFileSync( path.resolve( file ), 'utf8' ) );
	const { Database, checkStep, source } = await loadEngine( root, profile.database || 'wordpress-training' );
	const db = new Database( source );
	console.log( `\n${ path.basename( file ) }` );

	/** Same order of actions as in the browser. */
	const attempt = ( step, text ) => {
		db.reset();
		const setup = step.setup ?? profile.setup;
		const broken = setup && db.run( setup ).find( ( r ) => r.kind === 'error' );
		if ( broken ) {
			return { ok: false, issues: [ `setup: ${ broken.message }` ] };
		}
		const result = db.run( text ).pop();
		const needsSolution = step.solution && ( step.check.must || [] ).some( ( rule ) => 'result' in rule );
		const verdict = checkStep( step, { source: text, result, db, solution: needsSolution ? db.run( step.solution ).pop() : null } );
		return { ...verdict, error: result?.kind === 'error' ? result.message : '' };
	};

	if ( ! profile.steps?.length ) {
		const bad = db.run( profile.starter || 'SELECT 1' ).find( ( r ) => r.kind === 'error' );
		console.log( bad ? `FAIL playground starter: ${ bad.message }` : 'OK   playground starter' );
		failed += bad ? 1 : 0;
		continue;
	}
	profile.steps.forEach( ( step, n ) => {
		const label = `step ${ step.id ?? n + 1 } "${ step.title || '' }"`;
		if ( ! step.check ) {
			console.log( `INFO ${ label }: no check (read-only step)` );
			return;
		}
		const problems = [];
		if ( ! step.solution ) {
			problems.push( 'no solution' );
		} else {
			const v = attempt( step, step.solution );
			if ( ! v.ok ) {
				problems.push( `solution fails: ${ v.issues.join( ' | ' ) }${ v.error ? ` [${ v.error }]` : '' }` );
			}
		}
		if ( attempt( step, step.starter ?? profile.starter ?? '' ).ok ) {
			problems.push( 'starter already passes' );
		}
		failed += problems.length ? 1 : 0;
		console.log( problems.length ? `FAIL ${ label }: ${ problems.join( '; ' ) }` : `OK   ${ label }` );
	} );
}

console.log( failed ? `\n${ failed } problem(s).` : '\nAll good.' );
process.exit( failed ? 1 : 0 );
