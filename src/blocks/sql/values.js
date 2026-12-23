/**
 * SQL Terminal — MySQL value rules: NULL, exact decimals, case-insensitive text, dates, functions.
 *
 * JS types: null, number (integer or double), Dec (exact decimal), string (text and dates).
 */

import { SqlError } from './parser.js';

const pow10 = ( n ) => 10n ** BigInt( n );

export class Dec {
	constructor( v, s ) {
		this.v = v;
		this.s = s;
	}

	static from( value, scale ) {
		if ( value instanceof Dec ) {
			return scale === undefined ? value : value.round( scale );
		}
		const m = /^\s*([-+]?)(\d*)(?:\.(\d*))?(?:[eE]([-+]?\d+))?/.exec( String( value ) );
		if ( m[ 4 ] ) {
			return Dec.from( Number( m[ 0 ] ).toFixed( Math.min( scale ?? 10, 30 ) ), scale );
		}
		const frac = m[ 3 ] || '';
		const d = new Dec( BigInt( `${ m[ 1 ] === '-' ? '-' : '' }${ m[ 2 ] || '0' }${ frac }` ), frac.length );
		return scale === undefined ? d : d.round( scale );
	}

	/** Half away from zero, like MySQL. */
	round( s ) {
		if ( s >= this.s ) {
			return new Dec( this.v * pow10( s - this.s ), s );
		}
		const p = pow10( this.s - s );
		const half = p / 2n;
		const q = ( ( this.v < 0n ? -this.v : this.v ) + half ) / p;
		const out = this.v < 0n ? -q : q;
		return s < 0 ? new Dec( out * pow10( -s ), 0 ) : new Dec( out, s );
	}

	floor() {
		const p = pow10( this.s );
		const q = this.v / p;
		return Number( this.v < 0n && this.v % p !== 0n ? q - 1n : q );
	}

	toNumber() {
		return Number( this.toString() );
	}

	toString() {
		const neg = this.v < 0n;
		const t = ( neg ? -this.v : this.v ).toString().padStart( this.s + 1, '0' );
		return ( neg ? '-' : '' ) + ( this.s ? `${ t.slice( 0, -this.s ) }.${ t.slice( -this.s ) }` : t );
	}
}

export const isNum = ( v ) => typeof v === 'number' || v instanceof Dec;

export function toNum( v ) {
	if ( v === null || typeof v === 'number' ) {
		return v;
	}
	if ( v instanceof Dec ) {
		return v.toNumber();
	}
	const n = parseFloat( v );
	return Number.isNaN( n ) || ! /^\s*[-+]?[\d.]/.test( v ) ? 0 : n;
}

export function toStr( v ) {
	return v === null ? null : String( v );
}

export function truth( v ) {
	return v === null ? null : toNum( v ) !== 0;
}

const NON_ASCII = /[^\x00-\x7f]/; // eslint-disable-line no-control-regex

/** Key of a string under a *_ci collation: case, accents and trailing spaces do not matter. */
export function fold( s ) {
	let out = s;
	if ( NON_ASCII.test( out ) ) {
		out = out.normalize( 'NFD' ).replace( /[\u0300-\u036f]/g, '' );
	}
	return out.toLowerCase().replace( / +$/, '' );
}

const collator = new Intl.Collator( 'en', { sensitivity: 'base' } );
const DATE = /^\d{4}-\d\d-\d\d( \d\d:\d\d:\d\d)?$/;

function decCmp( a, b ) {
	const s = Math.max( a.s, b.s );
	const x = a.round( s ).v;
	const y = b.round( s ).v;
	return x < y ? -1 : x > y ? 1 : 0;
}

/** Compare two non-NULL values. */
export function cmp( a, b ) {
	if ( typeof a === 'string' && typeof b === 'string' ) {
		if ( a === b ) {
			return 0;
		}
		if ( a.length !== b.length && DATE.test( a ) && DATE.test( b ) ) {
			const x = a.length === 10 ? `${ a } 00:00:00` : a;
			const y = b.length === 10 ? `${ b } 00:00:00` : b;
			return x < y ? -1 : x > y ? 1 : 0;
		}
		const x = fold( a );
		const y = fold( b );
		return x === y ? 0 : collator.compare( x, y ) || ( x < y ? -1 : 1 );
	}
	if ( a instanceof Dec || b instanceof Dec ) {
		const exact = ( v ) => v instanceof Dec || Number.isInteger( v );
		if ( exact( a ) && exact( b ) ) {
			return decCmp( Dec.from( a ), Dec.from( b ) );
		}
	}
	const x = toNum( a );
	const y = toNum( b );
	return x < y ? -1 : x > y ? 1 : 0;
}

/** Sort order: NULL first. */
export function order( a, b ) {
	if ( a === null || b === null ) {
		return a === b ? 0 : a === null ? -1 : 1;
	}
	return cmp( a, b );
}

/** Key for GROUP BY, DISTINCT, hash join and indexes. */
export function keyOf( v ) {
	if ( v === null ) {
		return '\u0000';
	}
	if ( typeof v === 'string' ) {
		return `s${ fold( v ) }`;
	}
	return `n${ v instanceof Dec ? v.toNumber() : v }`;
}

export function arith( op, a, b ) {
	if ( a === null || b === null ) {
		return null;
	}
	const x = typeof a === 'string' ? toNum( a ) : a;
	const y = typeof b === 'string' ? toNum( b ) : b;
	const exact = ( v, raw ) => typeof raw !== 'string' && ( v instanceof Dec || Number.isInteger( v ) );
	const isExact = exact( x, a ) && exact( y, b );

	if ( op === '%' || op === 'DIV' ) {
		const m = toNum( y );
		if ( m === 0 ) {
			return null;
		}
		if ( op === 'DIV' ) {
			return Math.trunc( toNum( x ) / m );
		}
		if ( isExact && ( x instanceof Dec || y instanceof Dec ) ) {
			const p = Dec.from( x );
			const q = Dec.from( y );
			const s = Math.max( p.s, q.s );
			return new Dec( p.round( s ).v % q.round( s ).v, s );
		}
		return toNum( x ) % m;
	}
	if ( ! isExact ) {
		const p = toNum( x );
		const q = toNum( y );
		if ( op === '/' ) {
			return q === 0 ? null : p / q;
		}
		return op === '+' ? p + q : op === '-' ? p - q : p * q;
	}
	if ( op !== '/' && typeof x === 'number' && typeof y === 'number' ) {
		return op === '+' ? x + y : op === '-' ? x - y : x * y;
	}
	const p = Dec.from( x );
	const q = Dec.from( y );
	if ( op === '*' ) {
		return new Dec( p.v * q.v, p.s + q.s );
	}
	if ( op === '/' ) {
		if ( q.v === 0n ) {
			return null;
		}
		const s = p.s + 4;
		// One extra digit, then round half away from zero.
		return new Dec( ( p.v * pow10( q.s + 5 ) ) / q.v, s + 1 ).round( s );
	}
	const s = Math.max( p.s, q.s );
	const l = p.round( s ).v;
	const r = q.round( s ).v;
	return new Dec( op === '+' ? l + r : l - r, s );
}

export function likeRegExp( pattern ) {
	let re = '';
	for ( let i = 0; i < pattern.length; i++ ) {
		const ch = pattern[ i ];
		if ( ch === '\\' && i + 1 < pattern.length ) {
			re += pattern[ ++i ].replace( /[.*+?^${}()|[\]\\/]/g, '\\$&' );
		} else if ( ch === '%' ) {
			re += '[\\s\\S]*';
		} else if ( ch === '_' ) {
			re += '[\\s\\S]';
		} else {
			re += ch.replace( /[.*+?^${}()|[\]\\/]/g, '\\$&' );
		}
	}
	return new RegExp( `^${ re }$`, 'iu' );
}

/** Literal text before the first wildcard of a LIKE pattern. */
export function likePrefix( pattern ) {
	const m = /^(?:[^%_\\]|\\[\s\S])*/.exec( pattern )[ 0 ];
	return m.replace( /\\([\s\S])/g, '$1' );
}

const encoder = new TextEncoder();
export const byteLength = ( s ) => ( NON_ASCII.test( s ) ? encoder.encode( s ).length : s.length );

// ----- Dates (UTC, text in, text out) -----
export function parseDate( v ) {
	const m = /^(\d{4})-(\d\d?)-(\d\d?)(?:[ T](\d\d?):(\d\d?)(?::(\d\d?))?)?/.exec( String( v ) );
	if ( ! m || m[ 1 ] === '0000' ) {
		return null;
	}
	const d = new Date( Date.UTC( +m[ 1 ], +m[ 2 ] - 1, +m[ 3 ], +( m[ 4 ] || 0 ), +( m[ 5 ] || 0 ), +( m[ 6 ] || 0 ) ) );
	return d.getUTCMonth() === +m[ 2 ] - 1 ? d : null;
}

const iso = ( d ) => d.toISOString();
export const fmtDateTime = ( d ) => iso( d ).slice( 0, 19 ).replace( 'T', ' ' );
const fmtDate = ( d ) => iso( d ).slice( 0, 10 );

export function addInterval( v, n, unit, sign ) {
	const d = v === null || n === null ? null : parseDate( v );
	if ( ! d ) {
		return null;
	}
	const k = sign * toNum( n );
	const months = { MONTH: 1, QUARTER: 3, YEAR: 12 }[ unit ];
	if ( months ) {
		const day = d.getUTCDate();
		d.setUTCDate( 1 );
		d.setUTCMonth( d.getUTCMonth() + k * months );
		d.setUTCDate( Math.min( day, new Date( Date.UTC( d.getUTCFullYear(), d.getUTCMonth() + 1, 0 ) ).getUTCDate() ) );
	} else {
		d.setTime( d.getTime() + k * { SECOND: 1e3, MINUTE: 6e4, HOUR: 36e5, DAY: 864e5, WEEK: 6048e5 }[ unit ] );
	}
	return String( v ).length === 10 && ! /SECOND|MINUTE|HOUR/.test( unit ) ? fmtDate( d ) : fmtDateTime( d );
}

const MONTHS = [ 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December' ];
const DAYS = [ 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday' ];

function dateFormat( v, format ) {
	const d = parseDate( v );
	if ( ! d ) {
		return null;
	}
	const p = ( n ) => String( n ).padStart( 2, '0' );
	const map = {
		Y: d.getUTCFullYear(),
		y: p( d.getUTCFullYear() % 100 ),
		m: p( d.getUTCMonth() + 1 ),
		c: d.getUTCMonth() + 1,
		d: p( d.getUTCDate() ),
		e: d.getUTCDate(),
		H: p( d.getUTCHours() ),
		i: p( d.getUTCMinutes() ),
		s: p( d.getUTCSeconds() ),
		S: p( d.getUTCSeconds() ),
		M: MONTHS[ d.getUTCMonth() ],
		b: MONTHS[ d.getUTCMonth() ].slice( 0, 3 ),
		W: DAYS[ d.getUTCDay() ],
		a: DAYS[ d.getUTCDay() ].slice( 0, 3 ),
		w: d.getUTCDay(),
		T: iso( d ).slice( 11, 19 ),
	};
	return format.replace( /%([a-zA-Z%])/g, ( m, ch ) => ( ch === '%' ? '%' : map[ ch ] ?? ch ) );
}

function roundTo( v, n ) {
	if ( v instanceof Dec ) {
		return n < v.s ? v.round( n ) : v;
	}
	if ( typeof v === 'number' && Number.isInteger( v ) && n >= 0 ) {
		return v;
	}
	const p = 10 ** n;
	const x = toNum( v ) * p;
	return ( x < 0 ? -Math.round( -x ) : Math.round( x ) ) / p;
}

function extreme( values, sign ) {
	if ( values.includes( null ) ) {
		return null;
	}
	return values.reduce( ( a, b ) => ( cmp( a, b ) * sign >= 0 ? a : b ) );
}

function substring( s, pos, len ) {
	const p = toNum( pos );
	const n = len === undefined ? Infinity : toNum( len );
	if ( p === 0 || n <= 0 ) {
		return '';
	}
	const start = p > 0 ? p - 1 : s.length + p;
	return start < 0 ? '' : s.slice( start, start + n );
}

const trimmed = ( re ) => ( s ) => toStr( s ).replace( re, '' );

/** name: [ min args, max args, fn, keepNull ]. Without keepNull any NULL argument gives NULL. */
export const FUNCTIONS = {
	CONCAT: [ 1, 99, ( ...a ) => a.map( toStr ).join( '' ) ],
	CONCAT_WS: [ 2, 99, ( sep, ...a ) => ( sep === null ? null : a.filter( ( v ) => v !== null ).map( toStr ).join( toStr( sep ) ) ), true ],
	LENGTH: [ 1, 1, ( s ) => byteLength( toStr( s ) ) ],
	CHAR_LENGTH: [ 1, 1, ( s ) => [ ...toStr( s ) ].length ],
	LOWER: [ 1, 1, ( s ) => toStr( s ).toLowerCase() ],
	UPPER: [ 1, 1, ( s ) => toStr( s ).toUpperCase() ],
	TRIM: [ 1, 1, trimmed( /^ +| +$/g ) ],
	LTRIM: [ 1, 1, trimmed( /^ +/ ) ],
	RTRIM: [ 1, 1, trimmed( / +$/ ) ],
	LEFT: [ 2, 2, ( s, n ) => toStr( s ).slice( 0, Math.max( 0, toNum( n ) ) ) ],
	RIGHT: [ 2, 2, ( s, n ) => ( toNum( n ) > 0 ? toStr( s ).slice( -toNum( n ) ) : '' ) ],
	SUBSTRING: [ 2, 3, ( s, p, n ) => substring( toStr( s ), p, n ) ],
	SUBSTRING_INDEX: [
		3,
		3,
		( s, d, n ) => {
			const parts = toStr( s ).split( toStr( d ) );
			const k = toNum( n );
			return ( k >= 0 ? parts.slice( 0, k ) : parts.slice( k ) ).join( toStr( d ) );
		},
	],
	REPLACE: [ 3, 3, ( s, a, b ) => ( a === '' ? s : toStr( s ).split( toStr( a ) ).join( toStr( b ) ) ) ],
	INSTR: [ 2, 2, ( s, x ) => fold( toStr( s ) ).indexOf( fold( toStr( x ) ) ) + 1 ],
	LOCATE: [ 2, 3, ( x, s, p = 1 ) => fold( toStr( s ) ).indexOf( fold( toStr( x ) ), toNum( p ) - 1 ) + 1 ],
	FIND_IN_SET: [ 2, 2, ( x, s ) => toStr( s ).split( ',' ).findIndex( ( v ) => fold( v ) === fold( toStr( x ) ) ) + 1 ],
	LPAD: [ 3, 3, ( s, n, p ) => toStr( s ).slice( 0, toNum( n ) ).padStart( toNum( n ), toStr( p ) ) ],
	RPAD: [ 3, 3, ( s, n, p ) => toStr( s ).slice( 0, toNum( n ) ).padEnd( toNum( n ), toStr( p ) ) ],
	REPEAT: [ 2, 2, ( s, n ) => toStr( s ).repeat( Math.min( 10000, Math.max( 0, toNum( n ) ) ) ) ],
	REVERSE: [ 1, 1, ( s ) => [ ...toStr( s ) ].reverse().join( '' ) ],
	ROUND: [ 1, 2, ( v, n = 0 ) => roundTo( v, toNum( n ) ) ],
	FLOOR: [ 1, 1, ( v ) => ( v instanceof Dec ? v.floor() : Math.floor( toNum( v ) ) ) ],
	CEIL: [ 1, 1, ( v ) => ( v instanceof Dec ? -new Dec( -v.v, v.s ).floor() || 0 : Math.ceil( toNum( v ) ) ) ],
	ABS: [ 1, 1, ( v ) => ( v instanceof Dec ? new Dec( v.v < 0n ? -v.v : v.v, v.s ) : Math.abs( toNum( v ) ) ) ],
	MOD: [ 2, 2, ( a, b ) => arith( '%', a, b ) ],
	GREATEST: [ 2, 99, ( ...a ) => extreme( a, 1 ) ],
	LEAST: [ 2, 99, ( ...a ) => extreme( a, -1 ) ],
	FORMAT: [ 2, 2, ( v, n ) => Dec.from( v, toNum( n ) ).toString().replace( /^-?\d+/, ( m ) => m.replace( /\B(?=(\d{3})+$)/g, ',' ) ) ],
	COALESCE: [ 1, 99, ( ...a ) => a.find( ( v ) => v !== null ) ?? null, true ],
	IFNULL: [ 2, 2, ( a, b ) => ( a === null ? b : a ), true ],
	NULLIF: [ 2, 2, ( a, b ) => ( a !== null && b !== null && cmp( a, b ) === 0 ? null : a ), true ],
	IF: [ 3, 3, ( c, a, b ) => ( truth( c ) ? a : b ), true ],
	ISNULL: [ 1, 1, ( a ) => ( a === null ? 1 : 0 ), true ],
	DATE: [ 1, 1, ( v ) => ( parseDate( v ) ? fmtDate( parseDate( v ) ) : null ) ],
	YEAR: [ 1, 1, ( v ) => parseDate( v )?.getUTCFullYear() ?? null ],
	MONTH: [ 1, 1, ( v ) => ( parseDate( v ) ? parseDate( v ).getUTCMonth() + 1 : null ) ],
	DAY: [ 1, 1, ( v ) => parseDate( v )?.getUTCDate() ?? null ],
	HOUR: [ 1, 1, ( v ) => parseDate( v )?.getUTCHours() ?? null ],
	DAYOFWEEK: [ 1, 1, ( v ) => ( parseDate( v ) ? parseDate( v ).getUTCDay() + 1 : null ) ],
	DATE_FORMAT: [ 2, 2, dateFormat ],
	DATEDIFF: [
		2,
		2,
		( a, b ) => {
			const x = parseDate( a );
			const y = parseDate( b );
			return x && y ? Math.round( ( Date.parse( fmtDate( x ) ) - Date.parse( fmtDate( y ) ) ) / 864e5 ) : null;
		},
	],
	UNIX_TIMESTAMP: [ 1, 1, ( v ) => ( parseDate( v ) ? parseDate( v ).getTime() / 1e3 : 0 ) ],
};

Object.entries( {
	LCASE: 'LOWER',
	UCASE: 'UPPER',
	SUBSTR: 'SUBSTRING',
	MID: 'SUBSTRING',
	CEILING: 'CEIL',
	CHARACTER_LENGTH: 'CHAR_LENGTH',
	OCTET_LENGTH: 'LENGTH',
	DAYOFMONTH: 'DAY',
} ).forEach( ( [ alias, name ] ) => {
	FUNCTIONS[ alias ] = FUNCTIONS[ name ];
} );

export function castTo( v, type, args ) {
	if ( v === null ) {
		return null;
	}
	if ( type === 'CHAR' ) {
		return args.length ? toStr( v ).slice( 0, args[ 0 ] ) : toStr( v );
	}
	if ( type === 'DECIMAL' ) {
		return Dec.from( typeof v === 'string' ? /^\s*[-+]?\d*\.?\d*/.exec( v )[ 0 ] || '0' : v, args[ 1 ] || 0 );
	}
	if ( type === 'DATE' || type === 'DATETIME' ) {
		const d = parseDate( v );
		return d ? ( type === 'DATE' ? fmtDate( d ) : fmtDateTime( d ) ) : null;
	}
	return typeof v === 'string' ? Math.trunc( toNum( /^\s*[-+]?\d*/.exec( v )[ 0 ] ) ) : toNum( roundTo( v, 0 ) );
}

const RANGES = { tinyint: 127, smallint: 32767, mediumint: 8388607, int: 2147483647, bigint: Number.MAX_SAFE_INTEGER };

/** Value as the column stores it (strict mode). */
export function store( v, col, rowNumber ) {
	if ( v === null ) {
		if ( ! col.nullable ) {
			throw new SqlError( 1048, '23000', `Column '${ col.name }' cannot be null` );
		}
		return null;
	}
	if ( col.kind === 'int' ) {
		if ( typeof v === 'string' && ! /^\s*[-+]?\d+(\.\d+)?\s*$/.test( v ) ) {
			throw new SqlError( 1366, 'HY000', `Incorrect integer value: '${ v }' for column '${ col.name }' at row ${ rowNumber }` );
		}
		const n = toNum( roundTo( typeof v === 'string' ? Number( v ) : v, 0 ) );
		const max = RANGES[ col.base ] || RANGES.int;
		if ( n > ( col.unsigned ? max * 2 + 1 : max ) || n < ( col.unsigned ? 0 : -max - 1 ) ) {
			throw new SqlError( 1264, '22003', `Out of range value for column '${ col.name }' at row ${ rowNumber }` );
		}
		return n;
	}
	if ( col.kind === 'dec' ) {
		if ( typeof v === 'string' && ! /^\s*[-+]?(\d+\.?\d*|\.\d+)\s*$/.test( v ) ) {
			throw new SqlError( 1366, 'HY000', `Incorrect decimal value: '${ v }' for column '${ col.name }' at row ${ rowNumber }` );
		}
		return Dec.from( v, Number( col.args[ 1 ] || 0 ) );
	}
	if ( col.kind === 'double' ) {
		return toNum( v );
	}
	if ( col.kind === 'date' ) {
		if ( /^0000-00-00/.test( v ) ) {
			return col.base === 'date' ? '0000-00-00' : '0000-00-00 00:00:00';
		}
		const d = parseDate( v );
		if ( ! d ) {
			throw new SqlError( 1292, '22007', `Incorrect ${ col.base } value: '${ v }' for column '${ col.name }' at row ${ rowNumber }` );
		}
		return col.base === 'date' ? fmtDate( d ) : fmtDateTime( d );
	}
	const s = toStr( v );
	if ( col.args.length && s.length > Number( col.args[ 0 ] ) ) {
		throw new SqlError( 1406, '22001', `Data too long for column '${ col.name }' at row ${ rowNumber }` );
	}
	return s;
}
