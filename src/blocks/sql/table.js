/**
 * SQL Terminal — tables: columns, indexes, statistics, sample rows.
 */

import { SqlError } from './parser.js';
import { byteLength, Dec, fold, keyOf, store, toStr } from './values.js';

const KINDS = {
	int: 'tinyint smallint mediumint int integer bigint bool boolean',
	dec: 'decimal numeric',
	double: 'float double real',
	date: 'date datetime timestamp',
	str: 'char varchar tinytext text mediumtext longtext',
};
const KIND = {};
Object.entries( KINDS ).forEach( ( [ kind, names ] ) => names.split( ' ' ).forEach( ( n ) => ( KIND[ n ] = kind ) ) );
const INT_BYTES = { tinyint: 1, smallint: 2, mediumint: 3, int: 4, bigint: 8 };

export function makeColumn( def ) {
	const base = { integer: 'int', bool: 'tinyint', boolean: 'tinyint', numeric: 'decimal' }[ def.base ] || def.base;
	if ( ! KIND[ base ] ) {
		throw new SqlError( null, '', `The column type ${ def.base } is not supported by this training terminal.` );
	}
	const args = base === 'decimal' ? [ def.args[ 0 ] || '10', def.args[ 1 ] || '0' ] : KIND[ base ] === 'str' ? def.args : [];
	return { ...def, base, args, kind: KIND[ base ], lob: /text$/.test( base ) };
}

export function typeName( col ) {
	return col.base + ( col.args.length ? `(${ col.args.join( ',' ) })` : '' ) + ( col.unsigned ? ' unsigned' : '' );
}

/** Bytes of one index part, as EXPLAIN key_len counts them (utf8mb4). */
export function partLength( col, len ) {
	let n;
	if ( col.kind === 'int' ) {
		n = INT_BYTES[ col.base ];
	} else if ( col.kind === 'date' ) {
		n = col.base === 'date' ? 3 : col.base === 'timestamp' ? 4 : 5;
	} else if ( col.kind === 'dec' ) {
		const digits = [ 0, 1, 1, 2, 2, 3, 3, 4, 4, 4 ];
		const frac = Number( col.args[ 1 ] );
		const whole = Number( col.args[ 0 ] ) - frac;
		n = [ whole, frac ].reduce( ( sum, d ) => sum + Math.floor( d / 9 ) * 4 + digits[ d % 9 ], 0 );
	} else if ( col.kind === 'double' ) {
		n = 8;
	} else {
		n = ( len || Number( col.args[ 0 ] || 0 ) ) * 4 + ( col.base === 'char' ? 0 : 2 );
	}
	return n + ( col.nullable ? 1 : 0 );
}

export class Table {
	constructor( name, cols, engine = 'InnoDB' ) {
		this.name = name;
		this.cols = cols.map( makeColumn );
		this.engine = engine;
		this.indexes = [];
		this.source = null; // Lazy sample rows.
		this.data = [];
		this.auto = 1;
		this.cache = new Map();
	}

	get rows() {
		if ( this.source ) {
			const source = this.source;
			this.source = null;
			this.data = source();
			const auto = this.cols.findIndex( ( c ) => c.auto );
			this.auto = auto < 0 ? 1 : this.data.reduce( ( max, row ) => Math.max( max, row[ auto ] ), 0 ) + 1;
		}
		return this.data;
	}

	set rows( next ) {
		this.source = null;
		this.data = next;
		this.cache.clear();
	}

	col( name ) {
		const n = name.toLowerCase();
		return this.cols.findIndex( ( c ) => c.name.toLowerCase() === n );
	}

	memo( key, fn ) {
		if ( ! this.cache.has( key ) ) {
			this.cache.set( key, fn() );
		}
		return this.cache.get( key );
	}

	addIndex( def ) {
		const parts = def.parts.map( ( p ) => {
			const i = this.col( p.name );
			if ( i < 0 ) {
				throw new SqlError( 1072, '42000', `Key column '${ p.name }' doesn't exist in table` );
			}
			const col = this.cols[ i ];
			if ( col.lob && ! p.len ) {
				throw new SqlError( 1170, '42000', `BLOB/TEXT column '${ col.name }' used in key specification without a key length` );
			}
			if ( p.len && col.kind !== 'str' ) {
				throw new SqlError( 1089, 'HY000', "Incorrect prefix key; the used key part isn't a string, the used length is longer than the key part, or the storage engine doesn't support unique prefix keys" );
			}
			// A prefix as long as the column is the whole column.
			return { i, len: p.len && p.len !== Number( col.args[ 0 ] ) ? p.len : null };
		} );
		if ( this.indexes.some( ( x ) => x.name.toLowerCase() === def.name.toLowerCase() ) ) {
			throw def.name === 'PRIMARY'
				? new SqlError( 1068, '42000', 'Multiple primary key defined' )
				: new SqlError( 1061, '42000', `Duplicate key name '${ def.name }'` );
		}
		const bytes = parts.reduce( ( sum, p ) => sum + partLength( this.cols[ p.i ], p.len ), 0 );
		if ( bytes > 3072 + parts.length * 3 ) {
			throw new SqlError( 1071, '42000', 'Specified key was too long; max key length is 3072 bytes' );
		}
		const index = { name: def.name, unique: def.unique, parts };
		if ( def.unique && ! this.source ) {
			this.checkUnique( index, this.rows );
		}
		if ( def.name === 'PRIMARY' ) {
			parts.forEach( ( p ) => ( this.cols[ p.i ].nullable = false ) );
			this.indexes.unshift( index );
		} else if ( def.unique ) {
			// MySQL keeps unique keys before the others.
			const at = this.indexes.filter( ( x ) => x.unique ).length;
			this.indexes.splice( at, 0, index );
		} else {
			this.indexes.push( index );
		}
		this.cache.clear();
	}

	partKey( index, row, count = index.parts.length ) {
		let key = '';
		for ( let n = 0; n < count; n++ ) {
			const p = index.parts[ n ];
			const v = row[ p.i ];
			key += `${ keyOf( p.len && typeof v === 'string' ? v.slice( 0, p.len ) : v ) }\u0001`;
		}
		return key;
	}

	checkUnique( index, rows ) {
		const seen = new Set();
		rows.forEach( ( row ) => {
			if ( index.parts.some( ( p ) => row[ p.i ] === null ) ) {
				return;
			}
			const key = this.partKey( index, row );
			if ( seen.has( key ) ) {
				const entry = index.parts.map( ( p ) => toStr( row[ p.i ] ) ).join( '-' );
				throw new SqlError( 1062, '23000', `Duplicate entry '${ entry }' for key '${ this.name }.${ index.name }'` );
			}
			seen.add( key );
		} );
	}

	checkAllUnique( rows ) {
		this.indexes.filter( ( x ) => x.unique ).forEach( ( x ) => this.checkUnique( x, rows ) );
	}

	/** Map: key of the first `count` parts → rows. */
	lookup( index, count ) {
		return this.memo( `map:${ index.name }:${ count }`, () => {
			const map = new Map();
			this.rows.forEach( ( row ) => {
				const key = this.partKey( index, row, count );
				const list = map.get( key );
				if ( list ) {
					list.push( row );
				} else {
					map.set( key, [ row ] );
				}
			} );
			return map;
		} );
	}

	/** Average rows per value of the first `count` parts. */
	recPerKey( index, count ) {
		return this.rows.length / Math.max( 1, this.lookup( index, count ).size );
	}

	get rowBytes() {
		return this.memo( 'bytes', () => {
			const rows = this.rows;
			if ( ! rows.length ) {
				return 0;
			}
			const step = Math.max( 1, Math.floor( rows.length / 500 ) );
			let sum = 0;
			let n = 0;
			for ( let r = 0; r < rows.length; r += step, n++ ) {
				this.cols.forEach( ( c, i ) => {
					const v = rows[ r ][ i ];
					sum += v === null ? 0 : typeof v === 'string' && c.kind === 'str' ? byteLength( v ) + 1 : c.kind === 'date' ? 5 : INT_BYTES[ c.base ] || 8;
				} );
				sum += 20;
			}
			return Math.round( sum / n );
		} );
	}

	get dataLength() {
		return Math.max( 1, Math.ceil( ( this.rows.length * this.rowBytes ) / 15000 ) ) * 16384;
	}

	get indexLength() {
		return this.memo( 'ilen', () =>
			this.indexes
				.filter( ( x ) => x.name !== 'PRIMARY' )
				.reduce( ( sum, x ) => sum + Math.max( 1, Math.ceil( ( this.rows.length * this.entryBytes( x ) ) / 12000 ) ) * 16384, 0 )
		);
	}

	/** Average bytes of one index entry. */
	entryBytes( index ) {
		return this.memo( `entry:${ index.name }`, () => {
			const sample = this.rows.slice( 0, 200 );
			const sum = sample.reduce(
				( acc, row ) => acc + index.parts.reduce( ( s, p ) => s + ( typeof row[ p.i ] === 'string' && this.cols[ p.i ].kind === 'str' ? Math.min( p.len || 1e9, row[ p.i ].length ) + 1 : 8 ), 13 ),
				0
			);
			return sample.length ? sum / sample.length : 20;
		} );
	}

	defaultOf( col ) {
		if ( col.def !== null ) {
			return store( col.def, col, 1 );
		}
		return col.nullable ? null : undefined;
	}

	/** Shallow copy: rows are never changed in place. */
	snapshot() {
		const copy = Object.assign( Object.create( Table.prototype ), this );
		copy.cols = this.cols.map( ( c ) => ( { ...c } ) );
		copy.indexes = this.indexes.map( ( x ) => ( { ...x } ) );
		copy.cache = new Map();
		return copy;
	}

	ddl() {
		const q = ( n ) => `\`${ n }\``;
		const lines = this.cols.map( ( c ) => {
			let s = `  ${ q( c.name ) } ${ typeName( c ) }`;
			if ( ! c.nullable ) {
				s += ' NOT NULL';
			}
			if ( c.def !== null ) {
				s += ` DEFAULT '${ c.def }'`;
			} else if ( c.defNow ) {
				s += ' DEFAULT CURRENT_TIMESTAMP';
			} else if ( c.nullable && ! c.lob ) {
				s += ' DEFAULT NULL';
			}
			return s + ( c.auto ? ' AUTO_INCREMENT' : '' );
		} );
		this.indexes.forEach( ( x ) => {
			const parts = x.parts.map( ( p ) => q( this.cols[ p.i ].name ) + ( p.len ? `(${ p.len })` : '' ) ).join( ',' );
			lines.push( x.name === 'PRIMARY' ? `  PRIMARY KEY (${ parts })` : `  ${ x.unique ? 'UNIQUE ' : '' }KEY ${ q( x.name ) } (${ parts })` );
		} );
		const auto = this.cols.some( ( c ) => c.auto ) && this.rows.length ? ` AUTO_INCREMENT=${ this.auto }` : '';
		return `CREATE TABLE ${ q( this.name ) } (\n${ lines.join( ',\n' ) }\n) ENGINE=${ this.engine }${ auto } DEFAULT CHARSET=utf8mb4`;
	}
}

// ----- Sample rows from JSON -----

/** Repeatable pseudo-random number 0…1 for row n of a column. */
function rand( n, salt ) {
	let h = ( n * 374761393 + salt * 668265263 ) | 0;
	h = Math.imul( h ^ ( h >>> 13 ), 1274126177 );
	return ( ( h ^ ( h >>> 16 ) ) >>> 0 ) / 4294967296;
}

const saltOf = ( name ) => [ ...name ].reduce( ( h, ch ) => ( Math.imul( h, 31 ) + ch.charCodeAt( 0 ) ) | 0, 7 );

/**
 * One generated value. Rules: plain value, "text {i}", or an object:
 *   { seq, step, every }     numbers: start + step * floor((i - 1) / every)
 *   { cycle: [...], every }  values one after another
 *   { pick: [[value, weight], ...] }  repeatable random choice
 *   { int: [min, max] } / { decimal: [min, max, scale] }
 *   { date: [from, to] }     spread evenly over the rows
 *   { bytes: [min, max] }    filler text of this length
 *   { by: "column", map: { value: rule }, else: rule }  depends on another column of the row
 * pick, int, decimal, date and bytes also take { same: "column", every: n }: the values another table got for
 * this column, one per n rows. This way one order has the same total in wp_postmeta and in wp_wc_orders.
 */
function generate( rule, i, count, name, row ) {
	if ( typeof rule === 'string' ) {
		return rule.replace( /\{(\w+)\}/g, ( m, key ) => ( key === 'i' ? i : row[ key ] ?? m ) );
	}
	if ( rule === null || typeof rule !== 'object' ) {
		return rule;
	}
	const salt = saltOf( rule.same || name );
	const at = Math.floor( ( i - 1 ) / ( rule.every || 1 ) );
	const chance = () => rand( at + 1, salt );
	if ( 'seq' in rule ) {
		return rule.seq + ( rule.step ?? 1 ) * at;
	}
	if ( rule.cycle ) {
		return generate( rule.cycle[ at % rule.cycle.length ], i, count, name, row );
	}
	if ( rule.pick ) {
		let left = chance() * rule.pick.reduce( ( sum, p ) => sum + p[ 1 ], 0 );
		return generate( ( rule.pick.find( ( p ) => ( left -= p[ 1 ] ) < 0 ) || rule.pick[ 0 ] )[ 0 ], i, count, name, row );
	}
	if ( rule.int ) {
		return rule.int[ 0 ] + Math.floor( chance() * ( rule.int[ 1 ] - rule.int[ 0 ] + 1 ) );
	}
	if ( rule.decimal ) {
		const [ min, max, scale = 2 ] = rule.decimal;
		return ( min + chance() * ( max - min ) ).toFixed( scale );
	}
	if ( rule.date ) {
		const [ from, to ] = rule.date.map( ( d ) => Date.parse( `${ d }T00:00:00Z` ) );
		const time = from + ( ( to - from ) * ( i - 1 ) ) / Math.max( 1, count - 1 ) + chance() * 36e5;
		return new Date( Math.min( time, to ) ).toISOString().slice( 0, 19 ).replace( 'T', ' ' );
	}
	if ( rule.bytes ) {
		const n = Math.round( rule.bytes[ 0 ] + chance() * ( rule.bytes[ 1 ] - rule.bytes[ 0 ] ) );
		return 'a:3:{s:5:"items";s:4:"data";} '.repeat( Math.ceil( n / 30 ) ).slice( 0, n );
	}
	if ( rule.by ) {
		return generate( rule.map[ row[ rule.by ] ] ?? rule.else ?? null, i, count, name, row );
	}
	return null;
}

/**
 * @param {Table}  table Table.
 * @param {Object} spec  { rows: [ {column: value} ], generate: [ { count, set } ] }.
 */
export function sampleRows( table, spec ) {
	const blank = table.cols.map( ( c ) => table.defaultOf( c ) ?? ( c.kind === 'str' ? '' : null ) );
	const auto = table.cols.findIndex( ( c ) => c.auto );
	let next = 1;
	const rows = [];
	const push = ( object ) => {
		const row = blank.slice();
		Object.keys( object ).forEach( ( name ) => {
			const i = table.col( name );
			if ( i >= 0 ) {
				row[ i ] = store( object[ name ], table.cols[ i ], rows.length + 1 );
			}
		} );
		if ( auto >= 0 ) {
			row[ auto ] = table.cols[ auto ].name in object ? row[ auto ] : next;
			next = Math.max( next, row[ auto ] ) + 1;
		}
		rows.push( row );
	};
	( spec.rows || [] ).forEach( push );
	( spec.generate || [] ).forEach( ( { count, set } ) => {
		for ( let i = 1; i <= count; i++ ) {
			const object = {};
			Object.keys( set ).forEach( ( name ) => {
				object[ name ] = generate( set[ name ], i, count, name, object );
			} );
			push( object );
		}
	} );
	table.checkAllUnique( rows );
	return rows;
}

export { Dec, fold };
