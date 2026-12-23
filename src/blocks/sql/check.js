/**
 * Task checks for SQL challenge steps.
 *
 * Rules (each may carry `hint`), read against the last statement the learner ran:
 *
 *   { "result": "solution" }             same rows as the solution of the step ("ordered": true = same order too)
 *   { "rows": 10 }                       number of rows in the result
 *   { "column": "price" }                the result has this column
 *   { "affected": 60 }                   rows changed by INSERT / UPDATE / DELETE
 *   { "error": 1146 }                    the statement ends with this MySQL error code
 *   { "examined_max": 500 }              the engine read at most this many rows
 *   { "plan": { "table": "pm", "type": "ref", "key": "meta_key", "extra": "Using index" } }
 *                                        EXPLAIN of the statement has a row that matches ("type": ["ref", "range"] = any of)
 *   { "index": { "table": "wp_postmeta", "columns": ["meta_key", "meta_value"] } }
 *                                        an index starts with these columns
 *   { "statement": "explain" }           statement type: select, explain, insert, update, delete, alter…
 *   { "uses": "join" }                   join, left-join, where, group-by, having, order-by, limit, distinct, subquery, union, with
 *   { "text": "…" } / { "regex": "…" }   raw text, comments ignored, case ignored
 *   { "query": "SELECT …", "value": "0" }  first value of a control query run after the learner's statement
 */

import { keyOf } from './values.js';

const stripComments = ( source ) =>
	String( source || '' ).replace( /('(?:[^'\\]|\\[\s\S]|'')*'|"(?:[^"\\]|\\[\s\S]|"")*")|--(?=\s|$)[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\//g, ( m, str ) => str || ' ' );

function signature( result, ordered ) {
	const rows = ( result?.values || [] ).map( ( row ) => row.map( keyOf ).join( '\u0001' ) );
	return JSON.stringify( ordered ? rows : rows.sort() );
}

/** Everything a statement uses, subqueries included. */
function featuresOf( ast ) {
	const uses = new Set();
	const walk = ( node, depth ) => {
		if ( ! node || typeof node !== 'object' ) {
			return;
		}
		if ( Array.isArray( node ) ) {
			node.forEach( ( x ) => walk( x, depth ) );
			return;
		}
		if ( node.type === 'select' && depth ) {
			uses.add( 'subquery' );
		}
		if ( node.type === 'union' ) {
			uses.add( 'union' );
		}
		if ( node.ctes ) {
			uses.add( 'with' );
		}
		( Array.isArray( node.from ) ? node.from : [] ).forEach( ( f ) => {
			if ( f.join ) {
				uses.add( 'join' );
			}
			if ( f.join === 'left' || f.join === 'right' ) {
				uses.add( `${ f.join }-join` );
			}
		} );
		[ [ 'where', node.where ], [ 'group-by', node.group?.length ], [ 'having', node.having ], [ 'order-by', node.order?.length ], [ 'distinct', node.distinct ] ].forEach( ( [ name, on ] ) => on && uses.add( name ) );
		if ( typeof node.limit === 'number' ) {
			uses.add( 'limit' );
		}
		const inner = node.type === 'select' ? 1 : depth;
		Object.values( node ).forEach( ( x ) => walk( x, inner ) );
	};
	walk( ast?.type === 'explain' ? ast.q : ast, 0 );
	return uses;
}

/**
 * @param {Object} rule    Rule.
 * @param {Object} context { source, result, db, solution }: result = last item of db.run().
 */
export function ruleMatches( rule, { source, result, db, solution } ) {
	if ( 'error' in rule ) {
		return result.kind === 'error' && result.code === rule.error;
	}
	if ( 'result' in rule ) {
		return result.kind === 'rows' && ! result.isPlan && result.columns.length === solution?.columns?.length && signature( result, rule.ordered ) === signature( solution, rule.ordered );
	}
	if ( 'rows' in rule ) {
		return result.kind === 'rows' && result.rows.length === rule.rows;
	}
	if ( rule.column ) {
		return result.kind === 'rows' && result.columns.some( ( c ) => c.toLowerCase() === rule.column.toLowerCase() );
	}
	if ( 'affected' in rule ) {
		return result.kind === 'ok' && result.affected === rule.affected;
	}
	if ( 'examined_max' in rule ) {
		return result.kind !== 'error' && ! result.isPlan && result.examined <= rule.examined_max;
	}
	if ( rule.plan ) {
		const isExplain = result.ast?.type === 'explain';
		if ( ! isExplain && ! /^(select|union|update|delete)$/.test( result.ast?.type || '' ) ) {
			return false;
		}
		const plan = isExplain ? result : db.run( `EXPLAIN ${ result.sql }` )[ 0 ];
		const at = ( name ) => plan.columns.indexOf( name );
		const any = ( want, value ) => want === undefined || ( Array.isArray( want ) ? want : [ want ] ).includes( value );
		return plan.kind === 'rows' && plan.rows.some( ( row ) => any( rule.plan.table, row[ at( 'table' ) ] ) && any( rule.plan.type, row[ at( 'type' ) ] ) && any( rule.plan.key, row[ at( 'key' ) ] ) && ( ! rule.plan.extra || ( row[ at( 'Extra' ) ] || '' ).includes( rule.plan.extra ) ) );
	}
	if ( rule.index ) {
		const table = db.tables.get( rule.index.table );
		return Boolean( table?.indexes.some( ( x ) => rule.index.columns.every( ( name, n ) => x.parts[ n ] && table.cols[ x.parts[ n ].i ].name === name ) ) );
	}
	if ( rule.statement ) {
		return result.ast?.type === rule.statement;
	}
	if ( rule.uses ) {
		return featuresOf( result.ast ).has( rule.uses );
	}
	if ( rule.query ) {
		const probe = db.run( rule.query ).pop();
		return probe.kind === 'rows' && String( probe.rows[ 0 ]?.[ 0 ] ?? '' ) === String( rule.value );
	}
	if ( rule.regex ) {
		try {
			return new RegExp( rule.regex, 'im' ).test( stripComments( source ) );
		} catch ( e ) {
			return false;
		}
	}
	return Boolean( rule.text ) && stripComments( source ).toLowerCase().includes( String( rule.text ).toLowerCase() );
}

function describe( rule, negative ) {
	if ( rule.hint ) {
		return rule.hint;
	}
	if ( 'error' in rule ) {
		return `The statement should end with error ${ rule.error }.`;
	}
	if ( 'result' in rule ) {
		return 'The query runs, but its rows are not the expected ones.';
	}
	if ( 'rows' in rule ) {
		return `The result should have ${ rule.rows } row(s).`;
	}
	if ( rule.column ) {
		return `${ negative ? 'Remove' : 'Add' } the column ${ rule.column }.`;
	}
	if ( 'affected' in rule ) {
		return `The statement should change ${ rule.affected } row(s).`;
	}
	if ( 'examined_max' in rule ) {
		return `The query still reads too many rows (limit: ${ rule.examined_max }).`;
	}
	if ( rule.plan ) {
		return 'EXPLAIN shows a different plan.';
	}
	if ( rule.index ) {
		return `${ rule.index.table } needs an index on (${ rule.index.columns.join( ', ' ) }).`;
	}
	if ( rule.statement ) {
		return `Use ${ rule.statement.toUpperCase() }.`;
	}
	if ( rule.query ) {
		return 'The data is not in the expected state yet.';
	}
	return `${ negative ? 'Avoid' : 'Use' } ${ rule.uses || rule.text || rule.regex }.`;
}

/**
 * @param {Object} step    Step with `check`.
 * @param {Object} context See ruleMatches().
 * @return {{ok:boolean, issues:string[]}} Verdict.
 */
export function checkStep( step, context ) {
	const must = Array.isArray( step?.check?.must ) ? step.check.must : [];
	const mustNot = Array.isArray( step?.check?.must_not ) ? step.check.must_not : [];
	if ( ! context.result ) {
		return { ok: false, issues: [ 'Write a statement first.' ] };
	}
	if ( context.result.kind === 'error' && ! must.some( ( rule ) => 'error' in rule ) ) {
		return { ok: false, issues: [ 'The statement ends with an error: read it in the result.' ] };
	}
	const issues = [
		...must.filter( ( rule ) => ! ruleMatches( rule, context ) ).map( ( rule ) => describe( rule, false ) ),
		...mustNot.filter( ( rule ) => ruleMatches( rule, context ) ).map( ( rule ) => describe( rule, true ) ),
	];
	return { ok: issues.length === 0, issues };
}
