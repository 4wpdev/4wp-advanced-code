/**
 * Task checks for GraphQL challenge steps.
 *
 * The parser already proves the query is valid against the schema; these rules
 * prove it solves the task. Rules (each may carry `hint`):
 *
 *   { "field": "posts.nodes.title" }        selection path (aliases ignored, fragments expanded)
 *   { "field": "*.title" }                  any path ending with .title
 *   { "arg": "posts.first", "value": 5 }    argument (variables resolved), value optional
 *   { "arg": "posts.where.categoryName" }   nested input field
 *   { "operation": "mutation" }             operation type
 *   { "uses": "fragment" }                  fragment | variable | alias | directive | inline-fragment
 *   { "data": "posts.nodes.0.title", "value": "..." }  response data path (value optional)
 *   { "error": "Cannot query field" }       response has an error matching (regex)
 *   { "text": "..." } / { "regex": "..." }  raw text (comments ignored)
 */

import { Kind, valueFromASTUntyped, visit } from 'graphql';

function stripComments( source ) {
	return String( source || '' )
		.split( '\n' )
		.map( ( line ) => line.replace( /#.*$/, '' ) )
		.join( '\n' );
}

/**
 * Walk operations, expanding fragments.
 *
 * @param {Object} document  Parsed document.
 * @param {Object} variables Variables object.
 */
export function analyze( document, variables = {} ) {
	const fragments = {};
	const operations = [];
	const paths = new Set();
	const args = {};
	const uses = new Set();

	document.definitions.forEach( ( def ) => {
		if ( def.kind === Kind.FRAGMENT_DEFINITION ) {
			fragments[ def.name.value ] = def;
		}
		if ( def.kind === Kind.OPERATION_DEFINITION ) {
			operations.push( def );
			if ( def.variableDefinitions?.length ) {
				uses.add( 'variable' );
			}
		}
	} );

	visit( document, {
		Field( node ) {
			if ( node.alias ) {
				uses.add( 'alias' );
			}
		},
		Directive() {
			uses.add( 'directive' );
		},
		FragmentSpread() {
			uses.add( 'fragment' );
		},
		InlineFragment() {
			uses.add( 'inline-fragment' );
		},
	} );

	const walk = ( selectionSet, prefix, seen ) => {
		( selectionSet?.selections || [] ).forEach( ( sel ) => {
			if ( sel.kind === Kind.FIELD ) {
				const path = prefix ? `${ prefix }.${ sel.name.value }` : sel.name.value;
				paths.add( path );
				( sel.arguments || [] ).forEach( ( arg ) => {
					args[ path ] = args[ path ] || {};
					args[ path ][ arg.name.value ] = valueFromASTUntyped( arg.value, variables );
				} );
				walk( sel.selectionSet, path, seen );
			} else if ( sel.kind === Kind.INLINE_FRAGMENT ) {
				walk( sel.selectionSet, prefix, seen );
			} else if ( sel.kind === Kind.FRAGMENT_SPREAD ) {
				const name = sel.name.value;
				if ( fragments[ name ] && ! seen.has( name ) ) {
					walk( fragments[ name ].selectionSet, prefix, new Set( [ ...seen, name ] ) );
				}
			}
		} );
	};

	operations.forEach( ( op ) => walk( op.selectionSet, '', new Set() ) );

	return {
		operations: operations.map( ( op ) => op.operation ),
		paths,
		args,
		uses,
	};
}

function same( a, b ) {
	return JSON.stringify( a ) === JSON.stringify( b );
}

function dig( value, parts ) {
	return parts.reduce(
		( acc, key ) => ( acc === undefined || acc === null ? undefined : acc[ key ] ),
		value
	);
}

function matchArg( analysis, rule ) {
	const parts = String( rule.arg ).split( '.' );
	for ( let i = parts.length - 1; i >= 1; i-- ) {
		const fieldPath = parts.slice( 0, i ).join( '.' );
		const fieldArgs = analysis.args[ fieldPath ];
		if ( ! fieldArgs || ! ( parts[ i ] in fieldArgs ) ) {
			continue;
		}
		const value = dig( fieldArgs, parts.slice( i ) );
		if ( value === undefined ) {
			continue;
		}
		return ! ( 'value' in rule ) || same( value, rule.value );
	}
	return false;
}

/**
 * @param {Object} rule     Rule.
 * @param {Object} context  { source, analysis, result }.
 */
export function ruleMatches( rule, { source, analysis, result } ) {
	if ( rule.error ) {
		const re = new RegExp( rule.error, 'i' );
		return ( result?.errors || [] ).some( ( err ) => re.test( err.message ) );
	}
	if ( rule.data ) {
		const value = dig( result?.data, String( rule.data ).split( '.' ) );
		if ( value === undefined || value === null ) {
			return false;
		}
		return ! ( 'value' in rule ) || same( value, rule.value );
	}
	if ( ! analysis ) {
		return false;
	}
	if ( rule.field ) {
		const field = String( rule.field );
		if ( field.startsWith( '*.' ) ) {
			const tail = field.slice( 1 );
			return [ ...analysis.paths ].some( ( p ) => p === tail.slice( 1 ) || p.endsWith( tail ) );
		}
		return analysis.paths.has( field );
	}
	if ( rule.arg ) {
		return matchArg( analysis, rule );
	}
	if ( rule.operation ) {
		return analysis.operations.includes( rule.operation );
	}
	if ( rule.uses ) {
		return analysis.uses.has( rule.uses );
	}
	if ( rule.regex ) {
		try {
			return new RegExp( rule.regex, 'm' ).test( stripComments( source ) );
		} catch ( e ) {
			return false;
		}
	}
	if ( rule.text ) {
		return stripComments( source ).includes( rule.text );
	}
	return false;
}

function describe( rule, negative ) {
	if ( rule.hint ) {
		return rule.hint;
	}
	const verb = negative ? 'Remove' : 'Add';
	if ( rule.field ) {
		return `${ verb } the field path ${ rule.field }.`;
	}
	if ( rule.arg ) {
		return 'value' in rule
			? `${ negative ? 'Do not use' : 'Use' } ${ rule.arg }: ${ JSON.stringify( rule.value ) }.`
			: `${ negative ? 'Do not use' : 'Use' } the argument ${ rule.arg }.`;
	}
	if ( rule.operation ) {
		return negative ? `This is not a ${ rule.operation }.` : `Write a ${ rule.operation }.`;
	}
	if ( rule.uses ) {
		return negative ? `Do not use a ${ rule.uses }.` : `Use a ${ rule.uses }.`;
	}
	if ( rule.error ) {
		return 'The response should contain the expected error.';
	}
	if ( rule.data ) {
		return `The response should contain ${ rule.data }.`;
	}
	return `${ negative ? 'Avoid' : 'Use' } ${ rule.text || rule.regex }.`;
}

/**
 * @param {Object} step     Step with `check`.
 * @param {Object} context  { source, analysis, result, phase } — phase: syntax | validation | executed.
 * @return {{ok:boolean, issues:string[]}} Verdict.
 */
export function checkStep( step, context ) {
	const check = step?.check || {};
	const must = Array.isArray( check.must ) ? check.must : [];
	const mustNot = Array.isArray( check.must_not ) ? check.must_not : [];
	const expectsError = must.some( ( rule ) => rule.error );
	const issues = [];

	if ( ! expectsError ) {
		if ( context.phase === 'syntax' ) {
			return { ok: false, issues: [ 'Fix the syntax error first (see Response).' ] };
		}
		if ( context.phase === 'validation' ) {
			return { ok: false, issues: [ 'The query does not match the schema (see Response). Open Docs to check field names.' ] };
		}
		if ( context.result?.errors?.length ) {
			return { ok: false, issues: [ 'The query ran but returned errors (see Response).' ] };
		}
	}

	must.forEach( ( rule ) => {
		if ( ! ruleMatches( rule, context ) ) {
			issues.push( describe( rule, false ) );
		}
	} );
	mustNot.forEach( ( rule ) => {
		if ( ruleMatches( rule, context ) ) {
			issues.push( describe( rule, true ) );
		}
	} );

	return { ok: issues.length === 0, issues };
}
