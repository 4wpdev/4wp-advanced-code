/**
 * SQL Terminal — query planner and executor.
 *
 * One plan serves both EXPLAIN and execution: the engine reads rows exactly the way
 * the plan says and counts them, so an index changes the number of examined rows.
 * Costs follow the MySQL 8 defaults (row 0.1, page in memory 0.25).
 */

import { SqlError, unsupported } from './parser.js';
import { addInterval, arith, castTo, cmp, Dec, FUNCTIONS, isNum, keyOf, likePrefix, likeRegExp, order, toNum, toStr, truth } from './values.js';
import { partLength } from './table.js';

const AGGREGATES = new Set( [ 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'GROUP_CONCAT' ] );
const NUMERIC_FN = /^(LENGTH|CHAR_LENGTH|INSTR|LOCATE|FIND_IN_SET|ROUND|FLOOR|CEIL|CEILING|ABS|MOD|YEAR|MONTH|DAY|HOUR|DAYOFWEEK|DAYOFMONTH|DATEDIFF|UNIX_TIMESTAMP|ISNULL|COUNT|SUM|AVG)$/;
const COMPARE = {
	'=': ( n ) => n === 0,
	'<>': ( n ) => n !== 0,
	'<': ( n ) => n < 0,
	'>': ( n ) => n > 0,
	'<=': ( n ) => n <= 0,
	'>=': ( n ) => n >= 0,
};
const FLIP = { '=': '=', '<': '>', '>': '<', '<=': '>=', '>=': '<=' };
const bool = ( v ) => ( v === null ? null : v ? 1 : 0 );

// ----- Names -----

/** Find a column in the scope chain. */
function resolve( e, S ) {
	const n = e.n.toLowerCase();
	const t = e.t?.toLowerCase();
	let depth = 0;
	for ( let s = S; s; s = s.up, depth++ ) {
		let found = null;
		const max = s.visible ?? s.src.length;
		for ( let i = 0; i < max; i++ ) {
			const src = s.src[ i ];
			if ( ! src || ( t && src.alias.toLowerCase() !== t ) ) {
				continue;
			}
			const c = src.cols.findIndex( ( col ) => col.name.toLowerCase() === n );
			if ( c < 0 || ( found && src.using?.has( n ) ) ) {
				continue;
			}
			if ( found ) {
				throw new SqlError( 1052, '23000', `Column '${ e.t ? `${ e.t }.` : '' }${ e.n }' in ${ S.clause } is ambiguous`, e.line );
			}
			found = { depth, i, c };
		}
		if ( found ) {
			s.used[ found.i ].add( found.c );
			s.touched?.add( found.i );
			for ( let k = S; k !== s; k = k.up ) {
				k.outer = true;
			}
			return found;
		}
	}
	return null;
}

const unknown = ( e, S ) => new SqlError( 1054, '42S22', `Unknown column '${ e.t ? `${ e.t }.` : '' }${ e.n }' in '${ S.clause }'`, e.line );

/** Column of the local scope behind an expression, or null. */
function localColumn( e, S ) {
	if ( e.k !== 'col' ) {
		return null;
	}
	const saved = S.touched;
	S.touched = null;
	const hit = resolve( e, S );
	S.touched = saved;
	return hit && hit.depth === 0 ? hit : null;
}

function typeOf( e, S ) {
	switch ( e.k ) {
		case 'num':
		case 'un':
		case 'in':
		case 'between':
		case 'like':
		case 'isnull':
		case 'exists':
			return 'num';
		case 'bin':
			return e.b.k === 'interval' ? 'str' : 'num';
		case 'cast':
			return /SIGNED|DECIMAL/.test( e.type ) ? 'num' : 'str';
		case 'fn':
			return NUMERIC_FN.test( e.name ) ? 'num' : 'str';
		case 'col': {
			let s = S;
			const hit = resolve( e, S );
			for ( let d = hit?.depth || 0; d > 0; d-- ) {
				s = s.up;
			}
			const kind = hit ? s.src[ hit.i ].cols[ hit.c ].kind : 'str';
			return kind === 'str' || kind === 'date' ? 'str' : 'num';
		}
		case 'sub':
			return 'any';
		default:
			return 'str';
	}
}

// ----- Expressions -----

/** Compile an expression into ( context ) => value. Context: { r: rows by source, a: aggregates, up }. */
function compile( e, S ) {
	switch ( e.k ) {
		case 'num': {
			const v = /[.]/.test( e.v ) && ! /e/i.test( e.v ) ? Dec.from( e.v ) : Number( e.v );
			return () => v;
		}
		case 'str':
			return () => e.v;
		case 'null':
			return () => null;
		case 'col':
			return compileColumn( e, S );
		case 'bin':
			return compileBinary( e, S );
		case 'un': {
			const a = compile( e.a, S );
			return e.op === 'NOT' ? ( c ) => bool( truth( a( c ) ) === null ? null : ! truth( a( c ) ) ) : ( c ) => arith( '-', 0, a( c ) );
		}
		case 'isnull': {
			const a = compile( e.a, S );
			return ( c ) => bool( ( a( c ) === null ) !== e.not );
		}
		case 'istrue': {
			const a = compile( e.a, S );
			return ( c ) => bool( ( truth( a( c ) ) === Boolean( e.v ) ) !== e.not );
		}
		case 'between': {
			const [ a, lo, hi ] = [ e.a, e.lo, e.hi ].map( ( x ) => compile( x, S ) );
			return ( c ) => {
				const [ v, l, h ] = [ a( c ), lo( c ), hi( c ) ];
				if ( v === null || ( l === null && h === null ) ) {
					return null;
				}
				if ( ( l !== null && cmp( v, l ) < 0 ) || ( h !== null && cmp( v, h ) > 0 ) ) {
					return bool( e.not );
				}
				return l === null || h === null ? null : bool( ! e.not );
			};
		}
		case 'like': {
			const a = compile( e.a, S );
			const b = compile( e.b, S );
			let last;
			let re;
			return ( c ) => {
				const v = a( c );
				const p = b( c );
				if ( v === null || p === null ) {
					return null;
				}
				if ( p !== last ) {
					last = p;
					re = likeRegExp( toStr( p ) );
				}
				return bool( re.test( toStr( v ) ) !== e.not );
			};
		}
		case 'regexp': {
			const a = compile( e.a, S );
			const b = compile( e.b, S );
			return ( c ) => {
				const v = a( c );
				const p = b( c );
				if ( v === null || p === null ) {
					return null;
				}
				try {
					return bool( new RegExp( toStr( p ), 'iu' ).test( toStr( v ) ) !== e.not );
				} catch ( err ) {
					throw new SqlError( 3685, 'HY000', 'Illegal argument to a regular expression.' );
				}
			};
		}
		case 'in':
			return compileIn( e, S );
		case 'exists': {
			const plan = subquery( e.q, S );
			return ( c ) => bool( plan.exec( c, 1 ).length > 0 );
		}
		case 'sub': {
			const plan = subquery( e.q, S );
			if ( plan.columns.length !== 1 ) {
				throw new SqlError( 1241, '21000', 'Operand should contain 1 column(s)' );
			}
			return ( c ) => {
				const rows = plan.exec( c );
				if ( rows.length > 1 ) {
					throw new SqlError( 1242, '21000', 'Subquery returns more than 1 row' );
				}
				return rows.length ? rows[ 0 ][ 0 ] : null;
			};
		}
		case 'case': {
			const base = e.base ? compile( e.base, S ) : null;
			const when = e.when.map( ( [ a, b ] ) => [ compile( a, S ), compile( b, S ) ] );
			const other = compile( e.other, S );
			return ( c ) => {
				const v = base ? base( c ) : null;
				const hit = when.find( ( [ a ] ) => {
					const w = a( c );
					return base ? v !== null && w !== null && cmp( v, w ) === 0 : truth( w );
				} );
				return hit ? hit[ 1 ]( c ) : other( c );
			};
		}
		case 'cast': {
			const a = compile( e.a, S );
			return ( c ) => castTo( a( c ), e.type, e.args );
		}
		case 'fn':
			return compileCall( e, S );
		default:
			throw unsupported( 'This expression' );
	}
}

function compileColumn( e, S ) {
	const alias = ! e.t && S.aliases?.get( e.n.toLowerCase() );
	const byAlias = () => {
		const saved = S.aliases;
		S.aliases = null;
		const fn = compile( alias, S );
		S.aliases = saved;
		return fn;
	};
	if ( alias && S.aliasFirst ) {
		return byAlias();
	}
	const hit = resolve( e, S );
	if ( ! hit || ( hit.depth > 0 && alias ) ) {
		if ( alias ) {
			return byAlias();
		}
		throw unknown( e, S );
	}
	const { depth, i, c: at } = hit;
	if ( depth === 0 ) {
		if ( S.aggs && ! S.inAggregate ) {
			S.plain?.push( { e, i, c: at } );
		}
		return ( c ) => ( c.r[ i ] ? c.r[ i ][ at ] : null );
	}
	return ( c ) => {
		let ctx = c;
		for ( let d = depth; d > 0; d-- ) {
			ctx = ctx.up;
		}
		return ctx.r[ i ] ? ctx.r[ i ][ at ] : null;
	};
}

function compileBinary( e, S ) {
	const a = compile( e.a, S );
	if ( e.b.k === 'interval' ) {
		const n = compile( e.b.v, S );
		return ( c ) => addInterval( a( c ), n( c ), e.b.unit, e.op === '-' ? -1 : 1 );
	}
	const b = compile( e.b, S );
	if ( e.op === 'AND' ) {
		return ( c ) => {
			const x = truth( a( c ) );
			if ( x === false ) {
				return 0;
			}
			const y = truth( b( c ) );
			return y === false ? 0 : x === null || y === null ? null : 1;
		};
	}
	if ( e.op === 'OR' ) {
		return ( c ) => {
			const x = truth( a( c ) );
			if ( x ) {
				return 1;
			}
			const y = truth( b( c ) );
			return y ? 1 : x === null || y === null ? null : 0;
		};
	}
	if ( e.op === '<=>' ) {
		return ( c ) => bool( order( a( c ), b( c ) ) === 0 );
	}
	const test = COMPARE[ e.op ];
	if ( test ) {
		return ( c ) => {
			const x = a( c );
			if ( x === null ) {
				return null;
			}
			const y = b( c );
			return y === null ? null : bool( test( cmp( x, y ) ) );
		};
	}
	return ( c ) => arith( e.op, a( c ), b( c ) );
}

function compileIn( e, S ) {
	const a = compile( e.a, S );
	const verdict = ( v, values ) => {
		if ( v === null ) {
			return values.length ? null : bool( e.not );
		}
		let hasNull = false;
		for ( const x of values ) {
			if ( x === null ) {
				hasNull = true;
			} else if ( cmp( v, x ) === 0 ) {
				return bool( ! e.not );
			}
		}
		return hasNull ? null : bool( e.not );
	};
	if ( e.list ) {
		const list = e.list.map( ( x ) => compile( x, S ) );
		return ( c ) => verdict( a( c ), list.map( ( fn ) => fn( c ) ) );
	}
	const plan = subquery( e.q, S );
	if ( plan.columns.length !== 1 ) {
		throw new SqlError( 1241, '21000', 'Operand should contain 1 column(s)' );
	}
	if ( e.q.limit !== null ) {
		throw new SqlError( 1235, '42000', "This version of MySQL doesn't yet support 'LIMIT & IN/ALL/ANY/SOME subquery'" );
	}
	let cached = null;
	return ( c ) => {
		if ( plan.correlated ) {
			return verdict( a( c ), plan.exec( c ).map( ( row ) => row[ 0 ] ) );
		}
		const rows = plan.exec( c );
		if ( ! cached || cached.rows !== rows ) {
			const values = rows.map( ( row ) => row[ 0 ] );
			cached = { rows, values, keys: new Set( values.map( keyOf ) ), type: values.every( ( v ) => v === null || typeof v === 'string' ) ? 'string' : values.every( ( v ) => v === null || isNum( v ) ) ? 'number' : '' };
		}
		const v = a( c );
		const kind = isNum( v ) ? 'number' : typeof v;
		if ( v !== null && kind === cached.type && cached.values.length ) {
			return cached.keys.has( keyOf( v ) ) ? bool( ! e.not ) : cached.keys.has( keyOf( null ) ) ? null : bool( e.not );
		}
		return verdict( v, cached.values );
	};
}

function compileCall( e, S ) {
	if ( AGGREGATES.has( e.name ) ) {
		return compileAggregate( e, S );
	}
	const db = S.db;
	switch ( e.name ) {
		case 'NOW':
		case 'SYSDATE':
		case 'CURRENT_TIMESTAMP':
		case 'UTC_TIMESTAMP':
			return () => db.now;
		case 'CURDATE':
		case 'CURRENT_DATE':
			return () => db.now.slice( 0, 10 );
		case 'DATABASE':
		case 'SCHEMA':
			return () => db.name;
		case 'VERSION':
			return () => db.version;
	}
	if ( /^(DATE_ADD|DATE_SUB|ADDDATE|SUBDATE)$/.test( e.name ) ) {
		if ( e.args.length !== 2 || e.args[ 1 ].k !== 'interval' ) {
			throw new SqlError( 1064, '42000', `You have an error in your SQL syntax; ${ e.name }() needs a date and INTERVAL n unit`, e.line );
		}
		return compileBinary( { k: 'bin', op: /SUB/.test( e.name ) ? '-' : '+', a: e.args[ 0 ], b: e.args[ 1 ] }, S );
	}
	if ( e.name === 'UNIX_TIMESTAMP' && ! e.args.length ) {
		return () => FUNCTIONS.UNIX_TIMESTAMP[ 2 ]( db.now );
	}
	const def = Object.prototype.hasOwnProperty.call( FUNCTIONS, e.name ) && FUNCTIONS[ e.name ];
	if ( ! def ) {
		throw new SqlError( 1305, '42000', `FUNCTION ${ db.name }.${ e.raw } does not exist`, e.line );
	}
	const [ min, max, fn, keepNull ] = def;
	if ( e.star || e.args.length < min || e.args.length > max ) {
		throw new SqlError( 1582, '42000', `Incorrect parameter count in the call to native function '${ e.raw }'`, e.line );
	}
	const args = e.args.map( ( x ) => compile( x, S ) );
	return ( c ) => {
		const v = args.map( ( a ) => a( c ) );
		return ! keepNull && v.includes( null ) ? null : fn( ...v );
	};
}

function compileAggregate( e, S ) {
	if ( ! S.aggs || S.inAggregate ) {
		throw new SqlError( 1111, 'HY000', 'Invalid use of group function', e.line );
	}
	if ( ( e.star && e.name !== 'COUNT' ) || ( ! e.star && e.args.length !== 1 && e.name !== 'GROUP_CONCAT' ) || ( ! e.star && ! e.args.length ) ) {
		throw new SqlError( 1064, '42000', `You have an error in your SQL syntax; check the arguments of ${ e.name }()`, e.line );
	}
	S.inAggregate = true;
	const saved = S.aliases;
	S.aliases = null;
	const agg = {
		name: e.name,
		args: e.star ? [] : e.args.map( ( x ) => compile( x, S ) ),
		distinct: e.distinct,
		sep: e.sep,
		order: ( e.order || [] ).map( ( o ) => ( { fn: compile( o.e, S ), desc: o.desc } ) ),
	};
	S.aliases = saved;
	S.inAggregate = false;
	const slot = S.aggs.push( agg ) - 1;
	return ( c ) => c.a[ slot ];
}

function newState( agg ) {
	return { n: 0, v: null, seen: agg.distinct ? new Set() : null, list: [] };
}

function accumulate( agg, st, c ) {
	if ( ! agg.args.length ) {
		st.n++;
		return;
	}
	const vals = agg.args.map( ( fn ) => fn( c ) );
	if ( vals.includes( null ) ) {
		return;
	}
	const v = vals.length === 1 ? vals[ 0 ] : vals.map( toStr ).join( '' );
	if ( st.seen ) {
		const key = keyOf( v );
		if ( st.seen.has( key ) ) {
			return;
		}
		st.seen.add( key );
	}
	st.n++;
	if ( agg.name === 'SUM' || agg.name === 'AVG' ) {
		const x = typeof v === 'string' || ( typeof v === 'number' && ! Number.isInteger( v ) ) ? toNum( v ) : Dec.from( v );
		st.v = st.v === null ? x : typeof x === 'number' || typeof st.v === 'number' ? toNum( st.v ) + toNum( x ) : arith( '+', st.v, x );
	} else if ( agg.name === 'MIN' || agg.name === 'MAX' ) {
		if ( st.v === null || cmp( v, st.v ) * ( agg.name === 'MIN' ? -1 : 1 ) > 0 ) {
			st.v = v;
		}
	} else if ( agg.name === 'GROUP_CONCAT' ) {
		st.list.push( { v: toStr( v ), keys: agg.order.map( ( o ) => o.fn( c ) ) } );
	}
}

function finish( agg, st ) {
	if ( agg.name === 'COUNT' ) {
		return st.n;
	}
	if ( agg.name === 'AVG' ) {
		return st.v === null ? null : arith( '/', st.v, st.n );
	}
	if ( agg.name === 'GROUP_CONCAT' ) {
		if ( agg.order.length ) {
			st.list.sort( ( a, b ) => compareKeys( a.keys, b.keys, agg.order ) );
		}
		return st.list.length ? st.list.map( ( x ) => x.v ).join( agg.sep ).slice( 0, 1024 ) : null;
	}
	return st.v;
}

function compareKeys( a, b, spec ) {
	for ( let i = 0; i < spec.length; i++ ) {
		const n = order( a[ i ], b[ i ] );
		if ( n ) {
			return spec[ i ].desc ? -n : n;
		}
	}
	return 0;
}

// ----- Planning of FROM + WHERE -----

function conjuncts( e, out = [] ) {
	if ( e && e.k === 'bin' && e.op === 'AND' ) {
		conjuncts( e.a, out );
		conjuncts( e.b, out );
	} else if ( e ) {
		out.push( e );
	}
	return out;
}

/** a = 1 OR a = 2 → a IN (1, 2). */
function orToIn( e ) {
	if ( e.k !== 'bin' || e.op !== 'OR' ) {
		return e;
	}
	const parts = [];
	const walk = ( x ) => ( x.k === 'bin' && x.op === 'OR' ? ( walk( x.a ), walk( x.b ) ) : parts.push( x ) );
	walk( e );
	const first = parts[ 0 ];
	const same = parts.every( ( p ) => p.k === 'bin' && p.op === '=' && p.a.k === 'col' && p.a.n === first.a?.n && p.a.t === first.a?.t && ( p.b.k === 'num' || p.b.k === 'str' ) );
	return same ? { k: 'in', a: first.a, list: parts.map( ( p ) => p.b ), not: false } : e;
}

const isConst = ( e ) => /^(num|str|null)$/.test( e.k ) || ( e.k === 'un' && e.op === '-' && isConst( e.a ) );

function buildSources( S, list, ctes ) {
	let from = list;
	if ( list.some( ( f ) => f.join === 'right' ) ) {
		if ( list.length !== 2 ) {
			throw unsupported( 'RIGHT JOIN with more than two tables (rewrite it as LEFT JOIN)' );
		}
		from = [ { ...list[ 1 ], join: null, on: null }, { ...list[ 0 ], join: 'left', on: list[ 1 ].on, using: list[ 1 ].using } ];
		S.star = [ 1, 0 ];
	}
	from.forEach( ( f, i ) => {
		const src = { alias: f.alias, join: f.join, hint: f.hint, on: f.on };
		if ( S.src.some( ( s ) => s.alias.toLowerCase() === f.alias.toLowerCase() ) ) {
			throw new SqlError( 1066, '42000', `Not unique table/alias: '${ f.alias }'` );
		}
		const cte = f.table && ! f.table.schema && ctes?.get( f.table.name.toLowerCase() );
		if ( f.q || cte ) {
			const plan = cte || planQuery( S.db, f.q, null, ctes );
			src.plan = plan;
			src.cols = plan.columns.map( ( name, n ) => ( { name, kind: plan.kinds[ n ] || 'str', nullable: true } ) );
		} else {
			src.table = S.db.table( f.table );
			src.cols = src.table.cols;
		}
		S.src.push( src );
		S.used.push( new Set() );
		if ( f.using ) {
			src.using = new Set( f.using.map( ( n ) => n.toLowerCase() ) );
			f.using.forEach( ( n ) => {
				const left = S.src.slice( 0, i ).find( ( s ) => s.cols.some( ( c ) => c.name.toLowerCase() === n.toLowerCase() ) );
				if ( ! left ) {
					throw new SqlError( 1054, '42S22', `Unknown column '${ n }' in 'from clause'` );
				}
				const eq = { k: 'bin', op: '=', a: { k: 'col', t: left.alias, n }, b: { k: 'col', t: f.alias, n } };
				src.on = src.on ? { k: 'bin', op: 'AND', a: src.on, b: eq } : eq;
			} );
		}
	} );
}

/** Compile one condition and describe it for the planner. */
function condition( e, S ) {
	const raw = orToIn( e );
	S.touched = new Set();
	const outer = S.outer;
	S.outer = false;
	const cond = { e: raw, fn: compile( raw, S ), refs: S.touched, eqs: [], range: null };
	cond.outer = S.outer;
	S.outer = outer || cond.outer;

	/** The other side of a comparison. */
	const side = ( x ) => {
		S.touched = new Set();
		const fn = compile( x, S );
		return { fn, refs: S.touched, type: typeOf( x, S ), e: x };
	};
	const usable = ( col, value ) => {
		const kind = S.src[ col.i ].cols[ col.c ].kind;
		// A text column compared with a number converts every row: no index.
		return ! ( kind === 'str' && value.type === 'num' ) && ! value.refs.has( col.i );
	};
	if ( raw.k === 'bin' && FLIP[ raw.op ] ) {
		[ [ raw.a, raw.b, raw.op ], [ raw.b, raw.a, FLIP[ raw.op ] ] ].forEach( ( [ l, r, op ] ) => {
			const col = localColumn( l, S );
			if ( ! col ) {
				return;
			}
			const value = side( r );
			if ( ! usable( col, value ) ) {
				return;
			}
			if ( op === '=' ) {
				cond.eqs.push( { ...col, ...value, other: localColumn( r, S ) } );
			} else if ( ! value.refs.size ) {
				cond.range = { ...col, kind: 'cmp' };
			}
		} );
	} else if ( raw.k === 'isnull' && ! raw.not ) {
		const col = localColumn( raw.a, S );
		if ( col ) {
			cond.eqs.push( { ...col, fn: () => null, refs: new Set(), isNull: true } );
		}
	} else if ( ( raw.k === 'in' && raw.list && ! raw.not ) || ( raw.k === 'between' && ! raw.not ) || ( raw.k === 'like' && ! raw.not && raw.b.k === 'str' ) ) {
		const col = localColumn( raw.a, S );
		const values = raw.k === 'in' ? raw.list : raw.k === 'between' ? [ raw.lo, raw.hi ] : [ raw.b ];
		if ( col && values.map( side ).every( ( v ) => usable( col, v ) && ! v.refs.size ) ) {
			if ( raw.k === 'in' && raw.list.length === 1 ) {
				cond.eqs.push( { ...col, ...side( raw.list[ 0 ] ), other: null } );
			} else if ( raw.k !== 'like' || ( likePrefix( raw.b.v ) !== '' && S.src[ col.i ].cols[ col.c ].kind === 'str' ) ) {
				cond.range = { ...col, kind: raw.k };
			}
		}
	}
	S.touched = null;
	return cond;
}

/** Share of rows that pass a condition when no index statistics help (MySQL defaults). */
function guess( cond, S ) {
	const e = cond.e;
	const col = ( x ) => x && localColumn( x, S );
	if ( e.k === 'bin' ) {
		if ( e.op === 'OR' ) {
			const [ a, b ] = [ e.a, e.b ].map( ( x ) => guess( { e: x }, S ) );
			return a + b - a * b;
		}
		if ( e.op === 'AND' ) {
			return guess( { e: e.a }, S ) * guess( { e: e.b }, S );
		}
		if ( ! col( e.a ) && ! col( e.b ) ) {
			return 1;
		}
		return e.op === '=' ? 0.1 : e.op === '<>' ? 0.9 : FLIP[ e.op ] ? 0.3333 : 1;
	}
	if ( e.k === 'in' && e.list && col( e.a ) ) {
		const f = Math.min( 0.5, 0.1 * e.list.length );
		return e.not ? 1 - f : f;
	}
	if ( e.k === 'between' && col( e.a ) ) {
		return e.not ? 0.8889 : 0.1111;
	}
	if ( e.k === 'like' && col( e.a ) ) {
		return e.not ? 0.8889 : 0.1111;
	}
	if ( e.k === 'isnull' && col( e.a ) ) {
		return e.not ? 0.9 : 0.1;
	}
	return 1;
}

const NO_CONTEXT = { r: [], up: null };

/**
 * Plan of FROM + WHERE.
 *
 * @param {Object} S     Scope with sources; S.used must already hold every column the query needs.
 * @param {Array}  where Conditions of WHERE.
 * @param {Array}  on    Conditions of ON by source.
 * @param {Object} hint  { order: [{i, c, desc}] | null, group, limit } to choose an index that gives the order.
 */
function planJoin( S, where, on, hint ) {
	const n = S.src.length;

	// LEFT JOIN + a WHERE that rejects NULL rows = INNER JOIN.
	S.src.forEach( ( src, i ) => {
		if ( src.join === 'left' && where.some( ( w ) => ( ( w.e.k === 'bin' && COMPARE[ w.e.op ] ) || ( /^(in|between|like)$/.test( w.e.k ) ) || ( w.e.k === 'isnull' && w.e.not ) ) && [ w.e.a, w.e.b ].some( ( x ) => x && localColumn( x, S )?.i === i ) ) ) {
			src.join = 'inner';
		}
	} );
	const isLeft = ( i ) => S.src[ i ].join === 'left';

	const pool = where.slice();
	on.forEach( ( list, i ) => {
		if ( list && ! isLeft( i ) ) {
			pool.push( ...list );
		}
	} );

	// Equal columns share constants and values: a = b AND b = 5 gives a = 5.
	const derived = [];
	const eqs = pool.flatMap( ( cond ) => cond.eqs.map( ( eq ) => ( { ...eq, cond } ) ) );
	const id = ( x ) => `${ x.i }.${ x.c }`;
	const classes = new Map();
	eqs.filter( ( q ) => q.other && q.other.depth === 0 ).forEach( ( q ) => {
		const a = classes.get( id( q ) ) || [ { i: q.i, c: q.c, e: null } ];
		const b = classes.get( id( q.other ) ) || [ { i: q.other.i, c: q.other.c } ];
		if ( a !== b ) {
			const merged = [ ...a, ...b ];
			merged.forEach( ( m ) => classes.set( id( m ), merged ) );
		}
	} );
	new Set( classes.values() ).forEach( ( members ) => {
		const has = ( m ) => ( q ) => q.i === m.i && q.c === m.c;
		members.forEach( ( m ) => {
			members.forEach( ( o ) => {
				if ( o === m || o.i === m.i ) {
					return;
				}
				if ( ! eqs.some( ( q ) => has( m )( q ) && q.other && q.other.i === o.i && q.other.c === o.c ) ) {
					derived.push( { i: m.i, c: m.c, refs: new Set( [ o.i ] ), fn: ( c ) => ( c.r[ o.i ] ? c.r[ o.i ][ o.c ] : null ), other: { i: o.i, c: o.c, depth: 0 }, cond: null } );
				}
				eqs.filter( ( q ) => has( o )( q ) && ! q.refs.size ).forEach( ( q ) => derived.push( { ...q, i: m.i, c: m.c, cond: null } ) );
			} );
		} );
	} );

	const joinConds = ( i ) => ( isLeft( i ) ? on[ i ] || [] : pool );
	const eqsOf = ( i ) => ( isLeft( i ) ? joinConds( i ).flatMap( ( cond ) => cond.eqs.map( ( eq ) => ( { ...eq, cond } ) ) ) : [ ...eqs, ...derived ] ).filter( ( q ) => q.i === i );

	/** Rows of a constant range, counted with the real data. */
	const inRange = ( src, i, rows, conds ) => rows.filter( ( row ) => {
		const c = { r: [], up: null };
		c.r[ i ] = row;
		return conds.every( ( cond ) => cond.fn( c ) );
	} );

	/** All ways to read table i when the tables in `avail` are already read. */
	const accessPaths = ( i, avail ) => {
		const src = S.src[ i ];
		if ( ! src.table ) {
			const count = Math.max( 2, src.plan.estimate() );
			return [ { i, type: 'ALL', key: null, rows: count, cost: 1 + count * 0.1, consumed: new Set(), possible: [] } ];
		}
		const table = src.table;
		const total = table.rows.length;
		const pages = table.dataLength / 16384;
		const my = eqsOf( i ).filter( ( q ) => [ ...q.refs ].every( ( r ) => avail.has( r ) ) );
		const ranges = joinConds( i ).filter( ( cond ) => cond.range && cond.range.i === i && ! cond.outer );
		const paths = [];
		const possible = [];
		const covering = ( index ) => [ ...S.used[ i ] ].every( ( c ) => index.parts.some( ( p ) => p.i === c && ! p.len ) || table.indexes.find( ( x ) => x.name === 'PRIMARY' )?.parts.some( ( p ) => p.i === c ) );
		const allowed = ( index ) => {
			const h = src.hint;
			return ! h || ( h.type === 'IGNORE' ) !== h.names.some( ( name ) => name.toLowerCase() === index.name.toLowerCase() );
		};

		table.indexes.forEach( ( index ) => {
			if ( ! allowed( index ) ) {
				return;
			}
			const cover = covering( index );
			const used = [];
			for ( const p of index.parts ) {
				const options = my.filter( ( q ) => q.c === p.i );
				// A constant first, then the table read earliest.
				const place = ( q ) => Math.max( ...[ ...q.refs ].map( ( x ) => [ ...avail ].indexOf( x ) ) );
				const eq = options.find( ( q ) => ! q.refs.size ) || options.sort( ( a, b2 ) => place( a ) - place( b2 ) )[ 0 ];
				if ( ! eq ) {
					break;
				}
				used.push( eq );
			}
			if ( used.length || eqsOf( i ).some( ( q ) => q.c === index.parts[ 0 ].i ) || ranges.some( ( cond ) => cond.range.c === index.parts[ 0 ].i ) ) {
				possible.push( index.name );
			}
			const keyLen = ( count ) => index.parts.slice( 0, count ).reduce( ( sum, p ) => sum + partLength( table.cols[ p.i ], p.len ), 0 );
			// Index entries in half-full 16 KB pages, as MySQL estimates an index-only read.
			const perPage = 8192 / ( keyLen( index.parts.length ) + 8 ) + 1;
			const read = ( rows ) => ( cover && index.name !== 'PRIMARY' ? ( 0.25 * ( rows + perPage - 1 ) ) / perPage : rows * 0.25 );
			if ( used.length ) {
				const full = used.length === index.parts.length && index.unique && ! used.some( ( q ) => q.isNull );
				const isStatic = used.every( ( q ) => ! q.refs.size && ! q.cond?.outer );
				const consumed = new Set( used.filter( ( q, k ) => ! index.parts[ k ].len ).map( ( q ) => q.cond ) );
				let rows;
				if ( full ) {
					rows = 1;
				} else if ( isStatic ) {
					rows = ( table.lookup( index, used.length ).get( lookupKey( table, index, used, NO_CONTEXT ) ) || [] ).length;
				} else {
					rows = table.recPerKey( index, used.length );
				}
				rows = Math.max( 1, rows );
				const worst = Math.max( 2, Math.min( total / 10, pages * 3 ) );
				paths.push( {
					i,
					type: full ? ( isStatic ? 'const' : 'eq_ref' ) : 'ref',
					index,
					key: index.name,
					keyLen: keyLen( used.length ),
					eqs: used,
					ref: used.map( ( q ) => ( q.other && q.other.depth === 0 && q.refs.size ? `${ S.db.name }.${ S.src[ q.other.i ].alias }.${ S.src[ q.other.i ].cols[ q.other.c ].name }` : q.refs.size || ( q.e && ! isConst( q.e ) && q.e.k !== 'col' ) ? 'func' : q.cond?.outer && q.e?.k === 'col' ? `${ S.db.name }.${ q.e.t || '' }.${ q.e.n }` : 'const' ) ),
					rows,
					cost: Math.min( read( rows ), worst * 0.25 ) + rows * 0.1,
					consumed,
					cover,
					isStatic,
				} );
			}
			// Range on the next part after the equalities.
			const next = index.parts[ used.length ];
			const conds = next ? ranges.filter( ( cond ) => cond.range.c === next.i ) : [];
			let parts = used.length + 1;
			// a IN (…) AND b = 1: every value of the list continues into the next key part.
			while ( conds.length && index.parts[ parts ] && ranges.some( ( cond ) => conds.includes( cond ) && cond.range.c === index.parts[ parts - 1 ].i && cond.range.kind === 'in' ) ) {
				const { i: at } = index.parts[ parts ];
				const more = [ ...my.filter( ( q ) => q.c === at && q.cond && ! q.refs.size && ! q.cond.outer ).map( ( q ) => q.cond ), ...ranges.filter( ( cond ) => cond.range.c === at ) ];
				if ( ! more.length ) {
					break;
				}
				conds.push( ...more );
				parts++;
			}
			if ( conds.length && used.every( ( q ) => ! q.refs.size && ! q.cond?.outer ) ) {
				const base = used.length ? table.lookup( index, used.length ).get( lookupKey( table, index, used, NO_CONTEXT ) ) || [] : table.rows;
				const hit = inRange( src, i, base, conds );
				// A range that uses more key parts replaces ref on the same index.
				const ref = paths.findIndex( ( p ) => p.type === 'ref' && p.key === index.name );
				if ( ref >= 0 && hit.length < paths[ ref ].rows ) {
					paths.splice( ref, 1 );
				}
				paths.push( {
					i,
					type: 'range',
					index,
					key: index.name,
					keyLen: keyLen( parts ),
					eqs: used,
					rangeConds: conds,
					hit,
					ref: [],
					rows: Math.max( 1, hit.length ),
					cost: read( hit.length ) + hit.length * 0.1 + 0.1,
					consumed: new Set(),
					cover,
					isStatic: true,
				} );
			}
			if ( cover ) {
				paths.push( { i, type: 'index', index, key: index.name, keyLen: keyLen( index.parts.length ), eqs: [], ref: [], rows: total, cost: ( index.name === 'PRIMARY' ? pages * 0.25 + 0.01 : ( total * table.entryBytes( index ) ) / 16384 / 4 ) + total * 0.1, consumed: new Set(), cover: true } );
			}
		} );
		paths.push( { i, type: 'ALL', key: null, eqs: [], ref: [], rows: total, cost: pages * 0.25 + total * 0.1, consumed: new Set() } );
		paths.forEach( ( p ) => ( p.possible = possible ) );
		if ( src.hint?.type === 'FORCE' && paths.some( ( p ) => p.key ) ) {
			paths.filter( ( p ) => ! p.key ).forEach( ( p ) => ( p.cost += 1e9 ) );
		}
		return paths;
	};

	/** Share of rows left after the conditions the access path did not use. */
	const filtered = ( path, avail ) => {
		const { i } = path;
		const table = S.src[ i ].table;
		const seen = new Set( ( path.eqs || [] ).map( ( q ) => q.c ) );
		let share = 1;
		const conds = [ ...( isLeft( i ) ? [ ...( on[ i ] || [] ) ] : pool ) ].filter( ( cond ) => cond.refs.has( i ) && [ ...cond.refs ].every( ( r ) => r === i || avail.has( r ) ) );
		// Constants on several first parts of one index are counted together.
		const known = new Set();
		( table?.indexes || [] )
			.map( ( index ) => {
				const used = [];
				for ( const part of index.parts ) {
					const cond = conds.find( ( x ) => ! x.outer && ! path.consumed.has( x ) && x.eqs.some( ( q ) => q.i === i && q.c === part.i && ! q.refs.size ) );
					if ( ! cond || seen.has( part.i ) ) {
						break;
					}
					used.push( { cond, eq: cond.eqs.find( ( q ) => q.i === i && q.c === part.i ) } );
				}
				return { index, used };
			} )
			.filter( ( x ) => x.used.length > 1 )
			.sort( ( a, b ) => b.used.length - a.used.length )
			.slice( 0, 1 )
			.forEach( ( { index, used } ) => {
				share *= ( table.lookup( index, used.length ).get( lookupKey( table, index, used.map( ( x ) => x.eq ), NO_CONTEXT ) ) || [] ).length / Math.max( 1, table.rows.length );
				used.forEach( ( x ) => known.add( x.cond ) );
			} );
		conds.forEach( ( cond ) => {
			if ( known.has( cond ) || path.rangeConds?.includes( cond ) || path.consumed.has( cond ) ) {
				return;
			}
			const eq = cond.eqs.find( ( q ) => q.i === i );
			if ( eq && seen.has( eq.c ) ) {
				return;
			}
			const col = eq || cond.range;
			const index = table && col && table.indexes.find( ( x ) => x.parts[ 0 ].i === col.c );
			if ( eq ) {
				seen.add( eq.c );
			}
			if ( index && eq && ! eq.refs.size && ! cond.outer ) {
				share *= ( table.lookup( index, 1 ).get( lookupKey( table, index, [ eq ], NO_CONTEXT ) ) || [] ).length / Math.max( 1, table.rows.length );
			} else if ( index && eq ) {
				share *= Math.min( 1, table.recPerKey( index, 1 ) / Math.max( 1, table.rows.length ) );
			} else if ( index && cond.range && ! cond.outer ) {
				share *= inRange( S.src[ i ], i, table.rows, [ cond ] ).length / Math.max( 1, table.rows.length );
			} else {
				share *= guess( cond, S );
			}
		} );
		return Math.min( 1, Math.max( share, 0.0001 ) );
	};

	// ----- Join order: cheapest first -----
	let best = null;
	/** Rows of a table by constant conditions only. */
	const sizes = new Map();
	const size = ( i ) => {
		if ( ! sizes.has( i ) ) {
			sizes.set( i, Math.min( ...accessPaths( i, new Set() ).map( ( p ) => p.rows ) ) );
		}
		return sizes.get( i );
	};
	const search = ( chosen, avail, rows, cost ) => {
		if ( best && cost >= best.cost ) {
			return;
		}
		if ( chosen.length === n ) {
			best = { chosen, cost };
			return;
		}
		const open = [];
		for ( let i = 0; i < n; i++ ) {
			if ( avail.has( i ) ) {
				continue;
			}
			// A LEFT JOIN table waits for every table before it.
			let ready = true;
			for ( let k = 0; k < n; k++ ) {
				if ( ! avail.has( k ) && ( ( isLeft( i ) && k < i ) || ( isLeft( k ) && k < i && [ ...( on[ i ] || [] ) ].some( ( cond ) => cond.refs.has( k ) ) ) ) ) {
					ready = false;
				}
			}
			if ( ready ) {
				open.push( i );
			}
		}
		const steps = open.map( ( i ) => {
			const paths = accessPaths( i, avail );
			const single = n === 1 && hint ? chooseForOrder( paths, hint ) : null;
			const path = single || paths.reduce( ( a, b ) => ( b.cost < a.cost ? b : a ) );
			const buffer = chosen.length > 0 && ( path.type === 'ALL' || path.type === 'index' );
			return { path: { ...path, buffer, share: filtered( path, avail ) } };
		} );
		// Tables with one row by a constant key go first.
		const constant = steps.find( ( s ) => s.path.type === 'const' && ! isLeft( s.path.i ) );
		let bestRows = Infinity;
		let bestCost = Infinity;
		( constant ? [ constant ] : steps.sort( ( a, b ) => size( a.path.i ) - size( b.path.i ) ) ).forEach( ( { path } ) => {
			const stepCost = path.type === 'const' ? 0 : path.buffer ? path.cost + rows * path.rows * 0.1 : rows * path.cost;
			const outRows = Math.max( rows * path.rows * path.share, 0.001 );
			// Like optimizer_prune_level = 1: skip a start that is worse both in rows and in cost.
			if ( outRows >= bestRows && cost + stepCost >= bestCost ) {
				return;
			}
			// A table that could still be read by a key from a later table is no yardstick.
			const waits = path.rows >= 2 && eqsOf( path.i ).some( ( q ) => [ ...q.refs ].some( ( x ) => ! avail.has( x ) ) && S.src[ path.i ].table?.indexes.some( ( x ) => x.parts[ 0 ].i === q.c ) );
			if ( ! waits && outRows <= bestRows && cost + stepCost <= bestCost ) {
				bestRows = outRows;
				bestCost = cost + stepCost;
			}
			search( [ ...chosen, path ], new Set( [ ...avail, path.i ] ), outRows, cost + stepCost );
		} );
	};

	/** One table: an index may give the ORDER BY / GROUP BY order for free. */
	const chooseForOrder = ( paths, want ) => {
		const cols = want.group || want.order;
		if ( ! cols ) {
			return null;
		}
		const cheapest = paths.reduce( ( a, b ) => ( b.cost < a.cost ? b : a ) );
		const table = S.src[ 0 ].table;
		if ( ! table || cheapest.type === 'const' ) {
			return null;
		}
		const all = paths.slice();
		table.indexes.forEach( ( index ) => {
			if ( ! paths.some( ( p ) => p.type === 'index' && p.key === index.name ) && ! S.src[ 0 ].hint ) {
				all.push( {
					i: 0,
					type: 'index',
					index,
					key: index.name,
					keyLen: index.parts.reduce( ( sum, p ) => sum + partLength( table.cols[ p.i ], p.len ), 0 ),
					eqs: [],
					ref: [],
					rows: table.rows.length,
					cost: index.name === 'PRIMARY' ? cheapestAll( paths ).cost : table.rows.length * 0.35,
					consumed: new Set(),
					possible: cheapest.possible,
				} );
			}
		} );
		const share = filtered( cheapest, new Set() );
		const matching = Math.max( 1, cheapest.rows * share );
		const cost = ( p ) => {
			const sorted = givesOrder( S, p, cols, Boolean( want.group ) );
			const rows = Math.max( 1, p.rows );
			if ( ! sorted ) {
				return p.cost + matching * 0.01 + 0.5;
			}
			if ( want.limit !== null && ! want.group ) {
				// Stop as soon as LIMIT rows are found; each row is one jump to the table.
				const read = Math.min( rows, want.limit * ( rows / matching ) );
				return p.type === 'index' && ! p.cover ? Math.min( p.cost, read ) : p.cost * ( read / rows );
			}
			return p.cost;
		};
		// GROUP BY without a better key: an index in group order always wins over a temporary table.
		const grouped = want.group && cheapest.type === 'ALL' ? all.filter( ( p ) => p.type === 'index' && givesOrder( S, p, cols, true ) ) : [];
		const pick = ( grouped.length ? grouped : all ).reduce( ( a, b ) => ( cost( b ) < cost( a ) ? b : a ) );
		// Only the group columns are read and nothing is filtered: jump from group to group.
		if ( want.loose && pick.type === 'index' && ! pool.length ) {
			const loose = all.find( ( p ) => p.type === 'index' && p.cover && p.key !== 'PRIMARY' && givesOrder( S, p, cols, true ) );
			const groups = loose && table.lookup( loose.index, cols.length );
			if ( groups && groups.size * 10 < table.rows.length ) {
				const keyLen = loose.index.parts.slice( 0, cols.length ).reduce( ( sum, p ) => sum + partLength( table.cols[ p.i ], p.len ), 0 );
				return { ...loose, type: 'range', keyLen, rows: groups.size + 1, hit: [ ...groups.values() ].map( ( list ) => list[ 0 ] ), rangeConds: [], loose: true };
			}
		}
		if ( pick.type === 'index' && want.limit !== null && ! want.group && givesOrder( S, pick, cols, false ) ) {
			return { ...pick, rows: Math.min( pick.rows, Math.ceil( ( want.limit * pick.rows ) / matching ) ), early: true };
		}
		return pick;
	};
	const cheapestAll = ( paths ) => paths.find( ( p ) => p.type === 'ALL' );

	if ( n ) {
		search( [], new Set(), 1, 0 );
	}
	const steps = n ? best.chosen : [];

	// ----- Place conditions -----
	const done = new Set();
	const seen = new Set();
	steps.forEach( ( step ) => {
		seen.add( step.i );
		step.left = isLeft( step.i );
		step.conds = step.left ? ( on[ step.i ] || [] ) : [];
		const ready = pool.filter( ( cond ) => ! done.has( cond ) && [ ...cond.refs ].every( ( r ) => seen.has( r ) ) );
		ready.forEach( ( cond ) => done.add( cond ) );
		if ( step.left ) {
			step.after = ready;
		} else {
			step.conds = ready;
			step.after = [];
		}
		if ( step.buffer ) {
			step.hashEqs = eqsOf( step.i ).filter( ( q ) => q.refs.size && [ ...q.refs ].every( ( r ) => seen.has( r ) && r !== step.i ) );
		}
	} );
	const constants = pool.filter( ( cond ) => ! cond.refs.size );

	/** Run the join. emit() returns true to stop. */
	const run = ( up, emit ) => {
		const c = { r: new Array( n ).fill( null ), up };
		const stats = S.db.stats;
		if ( constants.some( ( cond ) => ! cond.fn( c ) ) ) {
			return;
		}
		const built = new Array( steps.length );
		const walk = ( at ) => {
			if ( at === steps.length ) {
				return emit( c );
			}
			const step = steps[ at ];
			const src = S.src[ step.i ];
			let rows;
			let count = true;
			if ( src.plan ) {
				rows = built[ at ] ||= src.plan.exec( null );
			} else if ( step.type === 'range' ) {
				rows = step.hit;
			} else if ( step.type === 'ref' || step.type === 'eq_ref' || step.type === 'const' ) {
				const key = lookupKey( src.table, step.index, step.eqs, c );
				rows = key === null ? [] : src.table.lookup( step.index, step.eqs.length ).get( key ) || [];
			} else {
				rows = src.table.rows;
				if ( step.early ) {
					rows = src.table.memo( `sorted:${ step.key }`, () => src.table.rows.slice().sort( ( a, b ) => {
						for ( const p of step.index.parts ) {
							const d = order( a[ p.i ], b[ p.i ] );
							if ( d ) {
								return d;
							}
						}
						return 0;
					} ) );
					if ( hint.order[ 0 ].desc ) {
						rows = src.table.memo( `reverse:${ step.key }`, () => rows.slice().reverse() );
					}
				}
			}
			if ( step.buffer ) {
				count = ! step.counted || step.counted !== c;
				step.counted = c;
				if ( count ) {
					stats.examined += rows.length;
				}
				count = false;
				if ( step.hashEqs.length ) {
					if ( ! step.map || step.mapFor !== rows ) {
						step.map = new Map();
						step.mapFor = rows;
						rows.forEach( ( row ) => {
							const key = step.hashEqs.map( ( q ) => coerceKey( row[ q.c ], src.cols[ q.c ] ) ).join( '\u0001' );
							( step.map.get( key ) || step.map.set( key, [] ).get( key ) ).push( row );
						} );
					}
					const vals = step.hashEqs.map( ( q ) => q.fn( c ) );
					rows = vals.includes( null ) ? [] : step.map.get( vals.map( ( v, k ) => coerceKey( v, src.cols[ step.hashEqs[ k ].c ] ) ).join( '\u0001' ) ) || [];
				}
			}
			let matched = false;
			for ( const row of rows ) {
				if ( count ) {
					stats.examined++;
				}
				c.r[ step.i ] = row;
				stats.guard();
				if ( ! step.conds.every( ( cond ) => truth( cond.fn( c ) ) ) ) {
					continue;
				}
				matched = true;
				if ( step.after.every( ( cond ) => truth( cond.fn( c ) ) ) && walk( at + 1 ) ) {
					return true;
				}
			}
			c.r[ step.i ] = null;
			if ( step.left && ! matched && step.after.every( ( cond ) => truth( cond.fn( c ) ) ) ) {
				return walk( at + 1 );
			}
			return false;
		};
		walk( 0 );
	};

	return { steps, run, constants };
}

/** Hash key of a value compared with a column: numbers and text stay comparable. */
function coerceKey( v, col ) {
	return keyOf( v !== null && ! isNum( v ) && col.kind !== 'str' && col.kind !== 'date' ? toNum( v ) : v !== null && isNum( v ) && col.kind === 'str' ? toStr( v ) : v );
}

function lookupKey( table, index, eqs, c ) {
	let key = '';
	for ( let k = 0; k < eqs.length; k++ ) {
		let v = eqs[ k ].fn( c );
		const part = index.parts[ k ];
		const col = table.cols[ part.i ];
		if ( v === null && ! eqs[ k ].isNull ) {
			return null;
		}
		if ( v !== null && col.kind === 'date' && typeof v === 'string' && v.length === 10 && col.base !== 'date' ) {
			v += ' 00:00:00';
		}
		if ( part.len && typeof v === 'string' ) {
			v = v.slice( 0, part.len );
		}
		key += `${ coerceKey( v, col ) }\u0001`;
	}
	return key;
}

/** Does the access path return rows in this order? */
function givesOrder( S, path, cols, anyOrder ) {
	if ( ! path.index || ! cols.length || cols.some( ( c ) => c.i !== path.i ) || ( path.type === 'range' && path.eqs.length === 0 && path.rangeConds.some( ( cond ) => cond.range.kind === 'in' ) && path.index.parts[ 0 ].i !== cols[ 0 ].c ) ) {
		return false;
	}
	const fixed = new Set( path.eqs.map( ( q ) => q.c ) );
	const parts = path.index.parts.slice( path.eqs.length );
	if ( path.index.name !== 'PRIMARY' ) {
		// InnoDB secondary indexes end with the primary key.
		S.src[ path.i ].table.indexes.find( ( x ) => x.name === 'PRIMARY' )?.parts.forEach( ( p ) => parts.push( p ) );
	}
	const wanted = cols.filter( ( c ) => ! fixed.has( c.c ) );
	if ( anyOrder ) {
		const need = new Set( wanted.map( ( c ) => c.c ) );
		return parts.slice( 0, need.size ).every( ( p ) => need.has( p.i ) && ! p.len );
	}
	return wanted.every( ( c, k ) => parts[ k ] && parts[ k ].i === c.c && ! parts[ k ].len && Boolean( c.desc ) === Boolean( wanted[ 0 ].desc ) );
}

// ----- SELECT -----

function subquery( q, S ) {
	const plan = planQuery( S.db, q, S, S.ctes );
	S.subs.push( plan );
	const exec = plan.exec;
	if ( ! plan.correlated ) {
		// The result does not depend on the outer row: run it once per statement.
		let memo = null;
		plan.exec = ( c, max ) => {
			if ( ! memo || memo.tick !== S.db.tick ) {
				memo = { tick: S.db.tick, rows: exec( c, max ) };
			}
			return memo.rows;
		};
	}
	return plan;
}

export function planQuery( db, q, up, ctes ) {
	let scope = ctes;
	if ( q.ctes ) {
		scope = new Map( ctes || [] );
		q.ctes.forEach( ( cte ) => {
			const plan = planQuery( db, cte.q, null, scope );
			if ( cte.cols ) {
				if ( cte.cols.length !== plan.columns.length ) {
					throw new SqlError( 1353, 'HY000', "In definition of view, derived table or common table expression, SELECT list and column names list have different column counts" );
				}
				plan.columns = cte.cols;
			}
			scope.set( cte.name.toLowerCase(), plan );
		} );
	}
	return q.type === 'union' ? planUnion( db, q, up, scope ) : planSelect( db, q, up, scope );
}

function planUnion( db, q, up, ctes ) {
	const plans = q.parts.map( ( part ) => planQuery( db, part, up, ctes ) );
	const columns = plans[ 0 ].columns;
	if ( plans.some( ( p ) => p.columns.length !== columns.length ) ) {
		throw new SqlError( 1222, '21000', 'The used SELECT statements have a different number of columns' );
	}
	const S = { db, up, src: [ { alias: '', cols: columns.map( ( name, n ) => ( { name, kind: plans[ 0 ].kinds[ n ] } ) ) } ], used: [ new Set() ], subs: [], clause: 'order clause' };
	const keys = q.order.map( ( o ) => {
		if ( o.e.k === 'num' ) {
			const n = Number( o.e.v ) - 1;
			if ( ! ( n in columns ) ) {
				throw new SqlError( 1054, '42S22', `Unknown column '${ o.e.v }' in 'order clause'` );
			}
			return { fn: ( c ) => c.r[ 0 ][ n ], desc: o.desc };
		}
		return { fn: compile( o.e, S ), desc: o.desc };
	} );
	return {
		type: 'union',
		q,
		plans,
		columns,
		kinds: plans[ 0 ].kinds,
		correlated: plans.some( ( p ) => p.correlated ),
		estimate: () => plans.reduce( ( sum, p ) => sum + p.estimate(), 0 ),
		exec( c ) {
			let rows = [];
			plans.forEach( ( p, i ) => {
				rows = rows.concat( p.exec( c ) );
				if ( i && ! q.all[ i - 1 ] ) {
					rows = unique( rows );
				}
			} );
			if ( keys.length ) {
				const sorted = rows.map( ( row ) => ( { row, keys: keys.map( ( k ) => k.fn( { r: [ row ], up: c } ) ) } ) );
				sorted.sort( ( a, b ) => compareKeys( a.keys, b.keys, keys ) );
				rows = sorted.map( ( x ) => x.row );
			}
			return q.limit === null ? rows : rows.slice( q.offset, q.offset + q.limit );
		},
	};
}

function unique( rows ) {
	const seen = new Set();
	return rows.filter( ( row ) => {
		const key = row.map( keyOf ).join( '\u0001' );
		return ! seen.has( key ) && seen.add( key );
	} );
}

/** Sources, WHERE and ON of SELECT, UPDATE and DELETE. */
export function openScope( db, q, up, ctes ) {
	const S = { db, up, ctes, src: [], used: [], subs: [], outer: false, touched: null, aliases: null, clause: 'field list' };
	buildSources( S, q.from, ctes );
	S.clause = 'on clause';
	const on = S.src.map( ( src, i ) => {
		if ( ! src.on ) {
			return src.join ? [] : null;
		}
		S.visible = i + 1;
		return conjuncts( src.on ).map( ( e ) => condition( e, S ) );
	} );
	S.visible = undefined;
	S.clause = 'where clause';
	const where = conjuncts( q.where ).map( ( e ) => condition( e, S ) );
	S.clause = 'field list';
	return { S, on, where };
}

function hasAggregate( e ) {
	if ( ! e || typeof e !== 'object' ) {
		return false;
	}
	if ( e.k === 'fn' && AGGREGATES.has( e.name ) ) {
		return true;
	}
	if ( e.k === 'sub' || e.k === 'exists' ) {
		return false;
	}
	return Object.entries( e ).some( ( [ key, v ] ) => key !== 'q' && ( Array.isArray( v ) ? v.flat().some( hasAggregate ) : typeof v === 'object' && hasAggregate( v ) ) );
}

function planSelect( db, q, up, ctes ) {
	const { S, on, where } = openScope( db, q, up, ctes );
	const items = q.items.flatMap( ( item ) => {
		if ( ! item.star ) {
			return [ item ];
		}
		const list = ( S.star || S.src.map( ( s, i ) => i ) ).filter( ( i ) => ! item.table || S.src[ i ].alias.toLowerCase() === item.table.toLowerCase() );
		if ( ! list.length ) {
			throw item.table ? new SqlError( 1051, '42S02', `Unknown table '${ item.table }'` ) : new SqlError( 1096, 'HY000', 'No tables used' );
		}
		// USING ( col ): the shared columns come first and only once.
		const shared = item.table ? [] : [ ...new Set( S.src.flatMap( ( src ) => [ ...( src.using || [] ) ] ) ) ];
		const isShared = ( c ) => shared.includes( c.name.toLowerCase() );
		const first = shared.map( ( n ) => S.src[ 0 ].cols.find( ( c ) => c.name.toLowerCase() === n ) ).filter( Boolean ).map( ( c ) => ( { e: { k: 'col', t: S.src[ 0 ].alias, n: c.name }, label: c.name } ) );
		return first.concat( list.flatMap( ( i ) =>
			S.src[ i ].cols
				.filter( ( c ) => ! ( isShared( c ) && ( i === 0 || S.src[ i ].using?.has( c.name.toLowerCase() ) ) ) )
				.map( ( c ) => ( { e: { k: 'col', t: S.src[ i ].alias, n: c.name }, label: c.name } ) )
		) );
	} );
	const aliases = new Map( items.filter( ( x ) => x.alias ).map( ( x ) => [ x.alias.toLowerCase(), x.e ] ) );
	const grouped = q.group.length > 0 || Boolean( q.having && hasAggregate( q.having ) ) || items.some( ( x ) => hasAggregate( x.e ) ) || q.order.some( ( o ) => hasAggregate( o.e ) );

	// GROUP BY: a column of the tables wins over an alias.
	S.clause = 'group statement';
	S.aliases = aliases;
	const groupExprs = q.group.map( ( e ) => {
		if ( e.k === 'num' ) {
			const item = items[ Number( e.v ) - 1 ];
			if ( ! item ) {
				throw new SqlError( 1054, '42S22', `Unknown column '${ e.v }' in 'group statement'` );
			}
			return item.e;
		}
		return e.k === 'col' && ! e.t && ! localColumn( e, S ) && aliases.get( e.n.toLowerCase() ) || e;
	} );
	if ( groupExprs.some( hasAggregate ) ) {
		throw new SqlError( 1056, '42000', `Can't group on '${ items.find( ( x ) => hasAggregate( x.e ) )?.label }'` );
	}
	const groupFns = groupExprs.map( ( e ) => compile( e, S ) );

	S.aggs = grouped ? [] : null;
	S.aliases = null;
	S.clause = 'field list';
	const plains = [];
	const track = ( e, where_ ) => {
		S.plain = [];
		const fn = compile( e, S );
		plains.push( { list: S.plain, e, ...where_ } );
		S.plain = null;
		return fn;
	};
	const fns = items.map( ( item, n ) => track( item.e, { n: n + 1, clause: 'SELECT list' } ) );
	const kinds = items.map( ( item ) => {
		const col = item.e.k === 'col' && resolve( item.e, S );
		return col && col.depth === 0 ? S.src[ col.i ].cols[ col.c ].kind : typeOf( item.e, S ) === 'num' ? 'double' : 'str';
	} );
	S.aliases = aliases;
	let having = null;
	if ( q.having ) {
		S.clause = 'having clause';
		having = compile( q.having, S );
	}
	S.clause = 'order clause';
	S.aliasFirst = true;
	const keys = q.order.map( ( o, n ) => {
		if ( o.e.k === 'num' ) {
			const at = Number( o.e.v ) - 1;
			if ( ! items[ at ] ) {
				throw new SqlError( 1054, '42S22', `Unknown column '${ o.e.v }' in 'order clause'` );
			}
			return { fn: fns[ at ], desc: o.desc, e: items[ at ].e };
		}
		const e = o.e.k === 'col' && ! o.e.t && aliases.get( o.e.n.toLowerCase() ) || o.e;
		const fn = track( o.e, { n: n + 1, clause: 'ORDER BY clause' } );
		plains[ plains.length - 1 ].e = e;
		return { fn, desc: o.desc, e };
	} );
	S.aliasFirst = false;
	S.aliases = null;

	if ( grouped ) {
		checkFullGroupBy( S, plains, groupExprs, [ ...where, ...on.flatMap( ( list ) => list || [] ) ], q.group.length > 0 );
	}

	const asCols = ( list ) => {
		const cols = list.map( ( x ) => ( { ...localColumn( x.e, S ), desc: x.desc } ) );
		return cols.length && cols.every( ( c ) => 'c' in c ) ? cols : null;
	};
	const groupCols = asCols( groupExprs.map( ( e ) => ( { e } ) ) );
	const orderCols = asCols( keys );
	const distinctCols = q.distinct && ! grouped ? asCols( items ) : null;
	const hint = {
		group: q.group.length ? groupCols : distinctCols,
		order: ! grouped && ! q.distinct ? orderCols : null,
		limit: q.limit === null ? null : q.limit + q.offset,
		loose: ! S.aggs?.length,
	};
	const join = planJoin( S, where, on, hint );

	// ----- Sorting and temporary tables -----
	const first = join.steps.find( ( s ) => s.type !== 'const' );
	const free = ( cols, any ) => ! first || ( cols && givesOrder( S, first, cols, any ) && ! ( join.steps.length > 1 && join.steps.some( ( s ) => s.buffer ) ) );
	const groupTemp = ( q.group.length > 0 && ! free( groupCols, true ) ) || ( q.distinct && ! grouped && ! free( distinctCols, true ) );
	const sameAsGroup = groupCols && orderCols && orderCols.length <= groupCols.length && orderCols.every( ( c, i ) => c.i === groupCols[ i ].i && c.c === groupCols[ i ].c );
	let sort = false;
	let temp = groupTemp;
	if ( keys.length && first ) {
		if ( grouped ) {
			sort = q.group.length > 0 && ! ( ! groupTemp && sameAsGroup );
			temp = temp || ( sort && ! sameAsGroup );
		} else {
			sort = ! free( orderCols, false );
			temp = temp || ( sort && join.steps.length > 1 && ( ! orderCols || orderCols.some( ( c ) => c.i !== first.i ) || join.steps.some( ( s ) => s.buffer ) ) );
		}
	}

	const backward = Boolean( ! grouped && ! sort && first && first.index && first.type !== 'const' && orderCols?.find( ( c ) => ! ( first.eqs || [] ).some( ( x ) => x.c === c.c ) )?.desc );

	const correlated = S.outer;
	const exec = ( c, max ) => {
		const out = [];
		const wantAll = grouped || keys.length > 0 || q.distinct;
		const stopAt = Math.min( q.limit === null ? Infinity : q.offset + q.limit, max ?? Infinity );
		const early = join.steps.length === 1 && join.steps[ 0 ].early;
		if ( stopAt === 0 ) {
			return out;
		}
		if ( grouped ) {
			const groups = new Map();
			join.run( c, ( ctx ) => {
				const key = groupFns.map( ( fn ) => keyOf( fn( ctx ) ) ).join( '\u0001' );
				let g = groups.get( key );
				if ( ! g ) {
					g = { r: ctx.r.slice(), up: c, st: S.aggs.map( newState ) };
					groups.set( key, g );
				}
				S.aggs.forEach( ( agg, i ) => accumulate( agg, g.st[ i ], ctx ) );
			} );
			if ( ! groups.size && ! q.group.length ) {
				groups.set( '', { r: [], up: c, st: S.aggs.map( newState ) } );
			}
			groups.forEach( ( g ) => {
				g.a = S.aggs.map( ( agg, i ) => finish( agg, g.st[ i ] ) );
				if ( ! having || truth( having( g ) ) ) {
					out.push( { row: fns.map( ( fn ) => fn( g ) ), keys: keys.map( ( k ) => k.fn( g ) ) } );
				}
			} );
		} else {
			join.run( c, ( ctx ) => {
				if ( having && ! truth( having( ctx ) ) ) {
					return false;
				}
				out.push( { row: fns.map( ( fn ) => fn( ctx ) ), keys: keys.map( ( k ) => k.fn( ctx ) ) } );
				return ( ! wantAll || ( early && ! q.distinct ) ) && out.length >= stopAt;
			} );
			if ( ! S.src.length && ! out.length && ! q.where ) {
				const ctx = { r: [], up: c };
				out.push( { row: fns.map( ( fn ) => fn( ctx ) ), keys: [] } );
			}
		}
		let rows = out;
		if ( q.distinct ) {
			const seen = new Set();
			rows = rows.filter( ( x ) => {
				const key = x.row.map( keyOf ).join( '\u0001' );
				return ! seen.has( key ) && seen.add( key );
			} );
		}
		if ( keys.length ) {
			rows.sort( ( a, b ) => compareKeys( a.keys, b.keys, keys ) );
		}
		return rows.slice( q.offset, stopAt ).map( ( x ) => x.row );
	};

	return {
		type: 'select',
		q,
		S,
		join,
		columns: items.map( ( x ) => x.label ),
		kinds,
		sort,
		temp,
		backward,
		correlated,
		exec,
		estimate: () => Math.max( 1, Math.round( join.steps.reduce( ( rows, s ) => rows * s.rows * s.share, 1 ) ) ),
	};
}

/** ONLY_FULL_GROUP_BY with functional dependencies through keys and equalities. */
function checkFullGroupBy( S, plains, groupExprs, conds, hasGroup ) {
	const id = ( i, c ) => `${ i }.${ c }`;
	const known = new Set();
	groupExprs.forEach( ( e ) => {
		const col = localColumn( e, S );
		if ( col ) {
			known.add( id( col.i, col.c ) );
		}
	} );
	const eqs = conds.flatMap( ( cond ) => cond.eqs );
	for ( let changed = true; changed; ) {
		changed = false;
		const add = ( key ) => {
			if ( ! known.has( key ) ) {
				known.add( key );
				changed = true;
			}
		};
		eqs.forEach( ( q ) => {
			if ( ! q.refs.size || ( q.other && known.has( id( q.other.i, q.other.c ) ) ) ) {
				add( id( q.i, q.c ) );
			}
		} );
		S.src.forEach( ( src, i ) => {
			src.table?.indexes
				.filter( ( x ) => x.unique && x.parts.every( ( p ) => ! p.len && ! src.cols[ p.i ].nullable && known.has( id( i, p.i ) ) ) )
				.forEach( () => src.cols.forEach( ( col, c ) => add( id( i, c ) ) ) );
		} );
	}
	const texts = new Set( groupExprs.map( ( e ) => JSON.stringify( e, skipLine ) ) );
	plains.forEach( ( item ) => {
		if ( texts.has( JSON.stringify( item.e, skipLine ) ) ) {
			return;
		}
		const bad = item.list.find( ( p ) => ! known.has( id( p.i, p.c ) ) );
		if ( ! bad ) {
			return;
		}
		const src = S.src[ bad.i ];
		const name = `${ S.db.name }.${ src.alias }.${ src.cols[ bad.c ].name }`;
		throw hasGroup
			? new SqlError( 1055, '42000', `Expression #${ item.n } of ${ item.clause } is not in GROUP BY clause and contains nonaggregated column '${ name }' which is not functionally dependent on columns in GROUP BY clause; this is incompatible with sql_mode=only_full_group_by`, bad.e.line )
			: new SqlError( 1140, '42000', `In aggregated query without GROUP BY, expression #${ item.n } of ${ item.clause } contains nonaggregated column '${ name }'; this is incompatible with sql_mode=only_full_group_by`, bad.e.line );
	} );
}

const skipLine = ( key, value ) => ( key === 'line' ? undefined : value );

/** UPDATE / DELETE: rows of the tables, read by the same planner. */
export function planChange( db, q ) {
	const { S, on, where } = openScope( db, q, null, null );
	if ( S.src.some( ( src ) => ! src.table ) ) {
		throw unsupported( 'UPDATE or DELETE with a derived table' );
	}
	S.used.forEach( ( set, i ) => S.src[ i ].cols.forEach( ( c, n ) => set.add( n ) ) );
	const set = ( q.set || [] ).map( ( [ col, e ] ) => {
		const hit = localColumn( col, S );
		if ( ! hit ) {
			throw unknown( col, S );
		}
		return { ...hit, fn: compile( e, S ), isDefault: false };
	} );
	S.clause = 'order clause';
	const keys = q.order.map( ( o ) => ( { fn: compile( o.e, S ), desc: o.desc, e: o.e } ) );
	const join = planJoin( S, where, on, null );
	return { type: q.type, q, S, join, set, keys, sort: keys.length > 0, temp: false };
}

// ----- EXPLAIN -----

export const EXPLAIN_COLUMNS = [ 'id', 'select_type', 'table', 'partitions', 'type', 'possible_keys', 'key', 'key_len', 'ref', 'rows', 'filtered', 'Extra' ];

function extraOf( step, S, at ) {
	const table = S.src[ step.i ].table;
	const out = [];
	const conds = step.conds;
	const isKeyed = /^(ref|eq_ref|const)$/.test( step.type );
	const bound = new Set( ( step.eqs || [] ).map( ( q, k ) => ( step.index.parts[ k ].len ? -1 : q.c ) ) );
	const rest = conds.filter( ( cond ) => {
		if ( isKeyed && step.consumed.has( cond ) ) {
			return false;
		}
		// b.x = a.y is already checked when the key was looked up through an equal column.
		return ! ( isKeyed && cond.eqs.some( ( q ) => q.i === step.i && bound.has( q.c ) ) );
	} );
	if ( step.type === 'const' ) {
		return step.cover ? [ 'Using index' ] : [];
	}
	const inIndex = ( cond ) =>
		table && step.index && step.index.name !== 'PRIMARY' && ! step.cover && cond.refs.size === 1 && ! S.subs.length && columnsOf( cond.e, S ).every( ( c ) => step.index.parts.some( ( p ) => p.i === c && ! p.len ) );
	const pushed = step.type === 'range' || step.type === 'ref' ? rest.filter( inIndex ) : [];
	const prefixRange = step.type === 'range' && step.index.parts[ step.eqs.length ].len;
	if ( pushed.length && ! prefixRange ) {
		out.push( 'Using index condition' );
	}
	if ( rest.length > pushed.length || prefixRange || step.after.length ) {
		out.push( 'Using where' );
	}
	const notNull = step.after.some( ( cond ) => cond.e.k === 'isnull' && ! cond.e.not && localColumn( cond.e.a, S )?.i === step.i && ! S.src[ step.i ].cols[ localColumn( cond.e.a, S ).c ].nullable );
	if ( step.left && notNull ) {
		out.push( 'Not exists' );
	}
	if ( step.loose ) {
		out.push( 'Using index for group-by' );
	} else if ( step.cover && step.type !== 'ALL' ) {
		out.push( 'Using index' );
	}
	if ( step.buffer && at > 0 ) {
		out.push( 'Using join buffer (hash join)' );
	}
	return out;
}

function columnsOf( e, S, out = [] ) {
	if ( e && typeof e === 'object' ) {
		if ( e.k === 'col' ) {
			const hit = localColumn( e, S );
			if ( hit ) {
				out.push( hit.c );
			}
		} else {
			Object.values( e ).forEach( ( v ) => ( Array.isArray( v ) ? v.flat() : [ v ] ).forEach( ( x ) => columnsOf( x, S, out ) ) );
		}
	}
	return out;
}

/** EXPLAIN rows of a plan. */
export function explain( plan ) {
	const rows = [];
	const notes = new Set();
	let next = 0;
	const visit = ( p, type ) => {
		if ( p.type === 'union' ) {
			const ids = p.plans.map( ( part, i ) => visit( part, i ? 'UNION' : type === 'SIMPLE' ? 'PRIMARY' : type ) );
			if ( p.q.all.some( ( all ) => ! all ) || p.q.order.length ) {
				rows.push( [ null, 'UNION RESULT', `<union${ ids.join( ',' ) }>`, null, 'ALL', null, null, null, null, null, null, `Using temporary${ p.q.order.length ? '; Using filesort' : '' }` ] );
			}
			return ids[ 0 ];
		}
		const id = ++next;
		const { S, join } = p;
		const inner = [ ...S.subs ];
		const derived = S.src.filter( ( src ) => src.plan ).map( ( src ) => src.plan );
		let label = type;
		if ( type === 'SIMPLE' && ( inner.length || derived.length ) ) {
			label = 'PRIMARY';
		}
		if ( p.type === 'delete' || p.type === 'update' ) {
			label = p.type.toUpperCase();
		}
		const mine = [];
		if ( ! join.steps.length ) {
			mine.push( [ id, label, null, null, null, null, null, null, null, null, null, 'No tables used' ] );
		}
		join.steps.forEach( ( step, at ) => {
			const src = S.src[ step.i ];
			const extra = extraOf( step, S, at );
			if ( step === ( join.steps.find( ( s ) => s.type !== 'const' ) || join.steps[ 0 ] ) ) {
				if ( p.backward ) {
					const at2 = extra.indexOf( 'Using index' );
					extra.splice( at2 < 0 ? extra.length : at2, 0, 'Backward index scan' );
				}
				if ( p.temp ) {
					extra.push( 'Using temporary' );
				}
				if ( p.sort ) {
					extra.push( 'Using filesort' );
				}
			}
			mine.push( [
				id,
				label,
				src.table ? src.alias : src.plan,
				null,
				step.type,
				step.possible.length ? step.possible.join( ',' ) : step.type === 'index' && step.cover ? step.key : null,
				step.key,
				step.key ? String( step.keyLen ) : null,
				step.ref?.length ? step.ref.join( ',' ) : null,
				Math.max( 1, Math.round( step.rows ) ),
				( Math.round( step.share * 10000 ) / 100 ).toFixed( 2 ),
				extra.length ? extra.join( '; ' ) : null,
			] );
		} );
		rows.push( ...mine );
		derived.forEach( ( d ) => {
			const child = visit( d, 'DERIVED' );
			mine.filter( ( row ) => row[ 2 ] === d ).forEach( ( row ) => ( row[ 2 ] = `<derived${ child }>` ) );
			notes.add( 'MySQL can merge a simple derived table or CTE into the outer query; this plan always builds it.' );
		} );
		inner.forEach( ( s ) => {
			visit( s, s.correlated ? 'DEPENDENT SUBQUERY' : 'SUBQUERY' );
			notes.add( 'MySQL can rewrite IN / EXISTS subqueries into a semijoin; this plan shows them as written.' );
		} );
		return id;
	};
	visit( plan, 'SIMPLE' );
	return { rows, notes: [ ...notes ] };
}

export { compile };
