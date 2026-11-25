#!/usr/bin/env node
/**
 * Verify a GraphQL Terminal profile without a browser.
 *
 *   npm run check:graphql -- assets/data/graphql/profiles/wpgraphql-first-queries.json
 *   npm run check:graphql -- path/to/profile.json --schema wpgraphql-training
 *
 * For every step with `check`:
 *   - the solution must pass (with solution_variables, auth from step/profile; mutations retried as logged in),
 *   - the starter must NOT pass (otherwise the step is solved before the learner types anything).
 * Exit code 1 when something fails.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
const require = createRequire( path.join( root, 'package.json' ) );
const graphqlPath = require.resolve( 'graphql' );
const { buildSchema, parse, validate, executeSync } = require( 'graphql' );

globalThis.window = globalThis;

// src/ files are ES modules in a CommonJS package: copy them as .mjs and point "graphql" to the resolved path.
const tmp = fs.mkdtempSync( path.join( os.tmpdir(), 'forwp-gql-' ) );
for ( const name of [ 'mock-resolvers', 'check' ] ) {
	const source = fs
		.readFileSync( path.join( root, 'src/blocks/graphql', `${ name }.js` ), 'utf8' )
		.replace( /from 'graphql'/g, `from ${ JSON.stringify( pathToFileURL( graphqlPath ).href ) }` )
		.replace( "'./mock-resolvers.js'", "'./mock-resolvers.mjs'" );
	fs.writeFileSync( path.join( tmp, `${ name }.mjs` ), source );
}
const { createStore, fieldResolver } = await import( pathToFileURL( path.join( tmp, 'mock-resolvers.mjs' ) ).href );
const { analyze, checkStep } = await import( pathToFileURL( path.join( tmp, 'check.mjs' ) ).href );

const args = process.argv.slice( 2 );
const file = args.find( ( a ) => ! a.startsWith( '--' ) );
if ( ! file ) {
	console.error( 'Usage: npm run check:graphql -- <profile.json> [--schema <name>]' );
	process.exit( 2 );
}
const profile = JSON.parse( fs.readFileSync( path.resolve( file ), 'utf8' ) );
const schemaName = args.includes( '--schema' ) ? args[ args.indexOf( '--schema' ) + 1 ] : profile.schema || 'wpgraphql-training';
const schemaDir = path.join( root, 'assets/data/graphql/schemas' );
const schema = buildSchema( fs.readFileSync( path.join( schemaDir, `${ schemaName }.graphql` ), 'utf8' ) );
const data = JSON.parse( fs.readFileSync( path.join( schemaDir, `${ schemaName }.json` ), 'utf8' ) );

function run( source, variables, auth ) {
	const store = createStore( data );
	let document;
	try {
		document = parse( source );
	} catch ( e ) {
		return { source, phase: 'syntax', analysis: null, result: { errors: [ e.toJSON() ] } };
	}
	const analysis = analyze( document, variables );
	const errors = validate( schema, document );
	if ( errors.length ) {
		return { source, phase: 'validation', analysis, result: { errors: errors.map( ( e ) => e.toJSON() ) } };
	}
	const out = executeSync( { schema, document, variableValues: variables, contextValue: { store, auth }, fieldResolver } );
	const result = {};
	if ( out.errors?.length ) {
		result.errors = out.errors.map( ( e ) => e.toJSON() );
	}
	result.data = out.data;
	return { source, phase: 'executed', analysis, result };
}

let failed = 0;
const steps = Array.isArray( profile.steps ) ? profile.steps : [];

if ( ! steps.length ) {
	const r = run( profile.starter || '{ __typename }', profile.variables || {}, Boolean( profile.auth ) );
	const ok = ! r.result.errors;
	console.log( `${ ok ? 'OK  ' : 'FAIL' } playground starter${ ok ? '' : ': ' + r.result.errors[ 0 ].message }` );
	failed += ok ? 0 : 1;
}

steps.forEach( ( step, index ) => {
	const label = `step ${ step.id ?? index + 1 } "${ step.title || '' }"`;
	if ( ! step.check ) {
		console.log( `INFO ${ label }: no check (read-only step)` );
		return;
	}
	const auth = Boolean( step.auth ?? profile.auth );
	const problems = [];

	if ( ! step.solution ) {
		problems.push( 'no solution' );
	} else {
		let r = run( step.solution, step.solution_variables || step.variables || {}, auth );
		let verdict = checkStep( step, r );
		if ( ! verdict.ok && ! auth ) {
			// Steps that teach "toggle Logged in" pass only with auth.
			r = run( step.solution, step.solution_variables || step.variables || {}, true );
			verdict = checkStep( step, r );
		}
		if ( ! verdict.ok ) {
			const err = r.result.errors?.[ 0 ]?.message;
			problems.push( `solution fails: ${ verdict.issues.join( ' | ' ) }${ err ? ` [${ err }]` : '' }` );
		}
	}

	const starter = step.starter ?? profile.starter ?? '';
	if ( starter ) {
		const r = run( starter, step.variables || {}, auth );
		if ( checkStep( step, r ).ok ) {
			problems.push( 'starter already passes' );
		}
	}

	if ( problems.length ) {
		failed++;
		console.log( `FAIL ${ label }: ${ problems.join( '; ' ) }` );
	} else {
		console.log( `OK   ${ label }` );
	}
} );

fs.rmSync( tmp, { recursive: true, force: true } );
console.log( failed ? `\n${ failed } problem(s).` : '\nAll good.' );
process.exit( failed ? 1 : 0 );
