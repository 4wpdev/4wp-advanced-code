/**
 * Load the SQL Terminal engine in Node: src/ files are ES modules in a CommonJS package, so copy them as .mjs.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export async function loadEngine( root, name = 'wordpress-training' ) {
	const tmp = fs.mkdtempSync( path.join( os.tmpdir(), 'forwp-sql-' ) );
	const dir = path.join( root, 'src/blocks/sql' );
	const files = [ 'parser', 'values', 'table', 'planner', 'engine', 'check' ].filter( ( f ) => fs.existsSync( path.join( dir, `${ f }.js` ) ) );
	files.forEach( ( f ) => fs.writeFileSync( path.join( tmp, `${ f }.mjs` ), fs.readFileSync( path.join( dir, `${ f }.js` ), 'utf8' ).replace( /'\.\/(\w+)\.js'/g, "'./$1.mjs'" ) ) );
	const load = ( f ) => ( files.includes( f ) ? import( pathToFileURL( path.join( tmp, `${ f }.mjs` ) ).href ) : {} );
	const modules = { ...( await load( 'engine' ) ), ...( await load( 'check' ) ) };
	fs.rmSync( tmp, { recursive: true, force: true } );
	const base = path.join( root, 'assets/data/sql/databases', name );
	return { ...modules, source: { sql: fs.readFileSync( `${ base }.sql`, 'utf8' ), data: JSON.parse( fs.readFileSync( `${ base }.json`, 'utf8' ) ) } };
}
