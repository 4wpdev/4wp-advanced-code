/**
 * SQL Terminal — training database in the browser.
 *
 * Nothing is sent to a server: tables, data and changes live in this object until Reset.
 */

import { parse, split, SqlError, unsupported } from './parser.js';
import { cmp, likeRegExp, order, store, toStr } from './values.js';
import { makeColumn, sampleRows, Table, typeName } from './table.js';
import { compile, EXPLAIN_COLUMNS, explain, planChange, planQuery } from './planner.js';

/** Stop a query that would freeze the page (a join without a condition). */
const MAX_ROWS = 2000000;
const MAX_MS = 4000;

const plural = ( n, word ) => `${ n } ${ word }${ n === 1 ? '' : 's' }`;

export class Database {
	/**
	 * @param {Object} source { sql: CREATE TABLE statements, data: { name, now, tables } }.
	 */
	constructor( source ) {
		this.source = source;
		this.name = source.data?.name || 'wordpress';
		this.now = source.data?.now || '2026-12-01 12:00:00';
		this.version = '8.0 (training)';
		this.reset();
	}

	reset() {
		this.tables = new Map();
		const stats = {
			examined: 0,
			loops: 0,
			until: 0,
			guard() {
				if ( ++stats.loops > MAX_ROWS || ( stats.loops % 5000 === 0 && Date.now() > stats.until ) ) {
					throw new SqlError( 3024, 'HY000', 'Query execution was interrupted, maximum statement execution time exceeded' );
				}
			},
		};
		this.stats = stats;
		this.tick = 0;
		this.saved = null;
		split( this.source.sql ).forEach( ( statement ) => this.create( parse( this.source.sql, statement ) ) );
		Object.entries( this.source.data?.tables || {} ).forEach( ( [ name, spec ] ) => {
			const table = this.tables.get( name );
			if ( table ) {
				table.source = () => sampleRows( table, spec );
			}
		} );
	}

	/** Table by name; information_schema.tables is built on request. */
	table( { schema, name, line } ) {
		const db = ( schema || this.name ).toLowerCase();
		if ( db === 'information_schema' ) {
			if ( name.toLowerCase() === 'tables' ) {
				return this.schemaTables();
			}
			throw unsupported( `information_schema.${ name }`, line );
		}
		const table = db === this.name.toLowerCase() && this.tables.get( name );
		if ( ! table ) {
			throw new SqlError( 1146, '42S02', `Table '${ schema || this.name }.${ name }' doesn't exist`, line );
		}
		return table;
	}

	schemaTables() {
		const s = ( name ) => ( { name, base: 'varchar', args: [ '64' ], nullable: true, def: null } );
		const n = ( name ) => ( { name, base: 'bigint', args: [], unsigned: true, nullable: true, def: null } );
		const t = new Table( 'tables', [ s( 'TABLE_SCHEMA' ), s( 'TABLE_NAME' ), s( 'TABLE_TYPE' ), s( 'ENGINE' ), n( 'TABLE_ROWS' ), n( 'AVG_ROW_LENGTH' ), n( 'DATA_LENGTH' ), n( 'INDEX_LENGTH' ), n( 'AUTO_INCREMENT' ) ] );
		t.rows = this.sorted().map( ( x ) => [ this.name, x.name, 'BASE TABLE', x.engine, x.rows.length, x.rowBytes, x.dataLength, x.indexLength, x.cols.some( ( c ) => c.auto ) ? x.auto : null ] );
		return t;
	}

	sorted() {
		return [ ...this.tables.values() ].sort( ( a, b ) => ( a.name < b.name ? -1 : 1 ) );
	}

	/**
	 * Run every statement of the text; stop at the first error.
	 *
	 * @param {string} text SQL.
	 * @return {Object[]} Results: { kind: rows | ok | error, sql, ast, … }.
	 */
	run( text ) {
		const out = [];
		let statements;
		try {
			statements = split( text );
		} catch ( e ) {
			return [ this.failure( e, text, null ) ];
		}
		for ( const statement of statements ) {
			let ast = null;
			this.stats.examined = 0;
			this.stats.loops = 0;
			this.stats.until = Date.now() + MAX_MS;
			this.tick++;
			try {
				ast = parse( text, statement );
				out.push( { sql: statement.text, ast, examined: 0, ...this.execute( ast ), ...( ast.type === 'explain' ? {} : { examined: this.stats.examined } ) } );
			} catch ( e ) {
				out.push( this.failure( e, statement.text, ast ) );
				break;
			}
		}
		return out;
	}

	/** EXPLAIN every SELECT, UPDATE and DELETE of the text without running it. */
	explain( text ) {
		let statements;
		try {
			statements = split( text );
		} catch ( e ) {
			return [ this.failure( e, text, null ) ];
		}
		const out = [];
		for ( const statement of statements ) {
			let ast = null;
			try {
				ast = parse( text, statement );
				if ( /^(select|union|update|delete)$/.test( ast.type ) ) {
					ast = { type: 'explain', q: ast };
				}
				if ( ast.type === 'explain' ) {
					out.push( { sql: `EXPLAIN ${ statement.text }`, ast, examined: 0, ...this.execute( ast ) } );
				}
			} catch ( e ) {
				out.push( this.failure( e, statement.text, ast ) );
				break;
			}
		}
		return out;
	}

	failure( e, sql, ast ) {
		if ( ! ( e instanceof SqlError ) ) {
			throw e;
		}
		return { kind: 'error', sql, ast, code: e.code, state: e.state, message: e.message, line: e.line, examined: 0 };
	}

	execute( ast ) {
		switch ( ast.type ) {
			case 'select':
			case 'union': {
				const plan = planQuery( this, ast, null, null );
				const rows = plan.exec( null );
				return { kind: 'rows', columns: plan.columns, values: rows, rows: rows.map( ( row ) => row.map( toStr ) ), plan };
			}
			case 'explain': {
				const change = ast.q.type === 'update' || ast.q.type === 'delete';
				const { rows, notes } = explain( change ? planChange( this, ast.q ) : planQuery( this, ast.q, null, null ) );
				return { kind: 'rows', columns: EXPLAIN_COLUMNS, values: rows, rows: rows.map( ( row ) => row.map( toStr ) ), notes, isPlan: true };
			}
			case 'tables': {
				const re = ast.like === null ? null : likeRegExp( ast.like );
				const names = this.sorted().map( ( t ) => t.name ).filter( ( name ) => ! re || re.test( name ) );
				return this.grid( [ `Tables_in_${ this.name }${ re ? ` (${ ast.like })` : '' }` ], names.map( ( name ) => [ name ] ) );
			}
			case 'status': {
				const re = ast.like === null ? null : likeRegExp( ast.like );
				return this.grid(
					[ 'Name', 'Engine', 'Rows', 'Avg_row_length', 'Data_length', 'Index_length', 'Auto_increment' ],
					this.sorted().filter( ( t ) => ! re || re.test( t.name ) ).map( ( t ) => [ t.name, t.engine, t.rows.length, t.rowBytes, t.dataLength, t.indexLength, t.cols.some( ( c ) => c.auto ) ? t.auto : null ] )
				);
			}
			case 'columns': {
				const t = this.table( ast.table );
				return this.grid(
					[ 'Field', 'Type', 'Null', 'Key', 'Default', 'Extra' ],
					t.cols.map( ( c, i ) => {
						const first = t.indexes.filter( ( x ) => x.parts[ 0 ].i === i );
						const primary = t.indexes.some( ( x ) => x.name === 'PRIMARY' && x.parts.some( ( p ) => p.i === i ) );
						return [ c.name, typeName( c ), c.nullable ? 'YES' : 'NO', primary ? 'PRI' : first.some( ( x ) => x.unique && x.parts.length === 1 ) ? 'UNI' : first.length ? 'MUL' : '', c.def ?? ( c.defNow ? 'CURRENT_TIMESTAMP' : null ), c.auto ? 'auto_increment' : '' ];
					} )
				);
			}
			case 'indexes': {
				const t = this.table( ast.table );
				return this.grid(
					[ 'Table', 'Non_unique', 'Key_name', 'Seq_in_index', 'Column_name', 'Collation', 'Cardinality', 'Sub_part', 'Null', 'Index_type' ],
					t.indexes.flatMap( ( x ) => x.parts.map( ( p, k ) => [ t.name, x.unique ? 0 : 1, x.name, k + 1, t.cols[ p.i ].name, 'A', t.lookup( x, k + 1 ).size, p.len, t.cols[ p.i ].nullable ? 'YES' : '', 'BTREE' ] ) )
				);
			}
			case 'showCreate': {
				const t = this.table( ast.table );
				return this.grid( [ 'Table', 'Create Table' ], [ [ t.name, t.ddl() ] ] );
			}
			case 'analyze':
				return this.grid( [ 'Table', 'Op', 'Msg_type', 'Msg_text' ], ast.tables.map( ( ref ) => [ `${ this.name }.${ this.table( ref ).name }`, 'analyze', 'status', 'OK' ] ) );
			case 'insert':
				return this.insert( ast );
			case 'update':
				return this.update( ast );
			case 'delete':
				return this.remove( ast );
			case 'create':
				this.commit();
				return this.create( ast );
			case 'alter':
				this.commit();
				return this.alter( ast );
			case 'drop': {
				const missing = ast.tables.filter( ( ref ) => ! this.tables.has( ref.name ) );
				if ( missing.length && ! ast.ifExists ) {
					throw new SqlError( 1051, '42S02', `Unknown table '${ missing.map( ( ref ) => `${ this.name }.${ ref.name }` ).join( ',' ) }'`, missing[ 0 ].line );
				}
				this.commit();
				ast.tables.forEach( ( ref ) => this.tables.delete( ref.name ) );
				return this.ok( 0 );
			}
			case 'truncate': {
				const t = this.table( ast.table );
				this.commit();
				t.rows = [];
				t.auto = 1;
				return this.ok( 0 );
			}
			case 'rename':
				this.commit();
				ast.pairs.forEach( ( [ from, to ] ) => this.rename( this.table( from ), to.name ) );
				return this.ok( 0 );
			case 'begin':
				this.saved = new Map( [ ...this.tables ].map( ( [ name, t ] ) => [ name, t.snapshot() ] ) );
				return this.ok( 0 );
			case 'commit':
				this.commit();
				return this.ok( 0 );
			case 'rollback':
				if ( this.saved ) {
					this.tables = this.saved;
					this.saved = null;
				}
				return this.ok( 0 );
			default:
				throw unsupported( ast.type );
		}
	}

	commit() {
		this.saved = null;
	}

	grid( columns, values ) {
		return { kind: 'rows', columns, values, rows: values.map( ( row ) => row.map( toStr ) ) };
	}

	ok( affected, info = '' ) {
		return { kind: 'ok', affected, info, message: `Query OK, ${ plural( affected, 'row' ) } affected` };
	}

	rename( table, name ) {
		if ( this.tables.has( name ) ) {
			throw new SqlError( 1050, '42S01', `Table '${ name }' already exists` );
		}
		this.tables.delete( table.name );
		table.name = name;
		this.tables.set( name, table );
	}

	create( ast ) {
		const { name } = ast.table;
		if ( this.tables.has( name ) ) {
			if ( ast.ifNotExists ) {
				return this.ok( 0 );
			}
			throw new SqlError( 1050, '42S01', `Table '${ name }' already exists`, ast.table.line );
		}
		const table = new Table( name, ast.cols, ast.engine );
		ast.indexes.forEach( ( index ) => table.addIndex( index ) );
		this.tables.set( name, table );
		return this.ok( 0 );
	}

	alter( ast ) {
		const original = this.table( ast.table );
		// All or nothing: work on a copy.
		const t = original.snapshot();
		ast.ops.forEach( ( op ) => {
			if ( op.op === 'addIndex' ) {
				t.addIndex( op.index );
			} else if ( op.op === 'dropIndex' ) {
				const at = t.indexes.findIndex( ( x ) => x.name.toLowerCase() === op.name.toLowerCase() );
				if ( at < 0 ) {
					throw new SqlError( 1091, '42000', `Can't DROP '${ op.name }'; check that column/key exists` );
				}
				t.indexes.splice( at, 1 );
			} else if ( op.op === 'addColumn' ) {
				if ( t.col( op.col.name ) >= 0 ) {
					throw new SqlError( 1060, '42S21', `Duplicate column name '${ op.col.name }'` );
				}
				const col = makeColumn( op.col );
				const value = t.defaultOf( col ) ?? ( col.nullable ? null : col.kind === 'str' ? '' : col.kind === 'date' ? '0000-00-00 00:00:00' : 0 );
				let at = t.cols.length;
				if ( op.after ) {
					at = t.col( op.after ) + 1;
					if ( ! at ) {
						throw new SqlError( 1054, '42S22', `Unknown column '${ op.after }' in '${ t.name }'` );
					}
				}
				const rows = t.rows.map( ( row ) => [ ...row.slice( 0, at ), value, ...row.slice( at ) ] );
				t.cols.splice( at, 0, col );
				t.indexes = t.indexes.map( ( x ) => ( { ...x, parts: x.parts.map( ( p ) => ( { ...p, i: p.i >= at ? p.i + 1 : p.i } ) ) } ) );
				t.rows = rows;
			} else if ( op.op === 'dropColumn' ) {
				const at = t.col( op.name );
				if ( at < 0 ) {
					throw new SqlError( 1091, '42000', `Can't DROP '${ op.name }'; check that column/key exists` );
				}
				const rows = t.rows.map( ( row ) => row.filter( ( v, i ) => i !== at ) );
				t.cols.splice( at, 1 );
				t.indexes = t.indexes
					.map( ( x ) => ( { ...x, parts: x.parts.filter( ( p ) => p.i !== at ).map( ( p ) => ( { ...p, i: p.i > at ? p.i - 1 : p.i } ) ) } ) )
					.filter( ( x ) => x.parts.length );
				t.rows = rows;
			} else if ( op.op === 'engine' ) {
				t.engine = op.name;
			}
			t.cache.clear();
		} );
		this.tables.set( original.name, t );
		ast.ops.filter( ( op ) => op.op === 'rename' ).forEach( ( op ) => this.rename( t, op.to.name ) );
		return this.ok( 0, 'Records: 0  Duplicates: 0  Warnings: 0' );
	}

	insert( ast ) {
		const t = this.table( ast.table );
		const cols = ast.cols
			? ast.cols.map( ( name ) => {
				const i = t.col( name );
				if ( i < 0 ) {
					throw new SqlError( 1054, '42S22', `Unknown column '${ name }' in 'field list'` );
				}
				return i;
			} )
			: t.cols.map( ( c, i ) => i );
		const scope = { db: this, src: [], used: [], subs: [], up: null, clause: 'field list' };
		const DEFAULT = Symbol( 'default' );
		const input = ast.q
			? planQuery( this, ast.q, null, null ).exec( null )
			: ast.rows.map( ( row ) => row.map( ( e ) => ( e.k === 'default' ? DEFAULT : compile( e, scope )( { r: [], up: null } ) ) ) );
		let next = ( t.rows, t.auto );
		let firstId = null;
		const added = input.map( ( vals, n ) => {
			if ( vals.length !== cols.length ) {
				throw new SqlError( 1136, '21S01', `Column count doesn't match value count at row ${ n + 1 }` );
			}
			const row = t.cols.map( ( c, i ) => {
				const at = cols.indexOf( i );
				let v = at < 0 ? DEFAULT : vals[ at ];
				if ( c.auto && ( v === DEFAULT || v === null || v === 0 ) ) {
					firstId ??= next;
					return next++;
				}
				if ( v === DEFAULT ) {
					v = c.defNow ? this.now : t.defaultOf( c );
					if ( v === undefined ) {
						throw new SqlError( 1364, 'HY000', `Field '${ c.name }' doesn't have a default value` );
					}
					return v;
				}
				const stored = store( v, c, n + 1 );
				if ( c.auto ) {
					next = Math.max( next, stored + 1 );
				}
				return stored;
			} );
			return row;
		} );
		let kept = added;
		if ( ast.ignore ) {
			kept = [];
			added.forEach( ( row ) => {
				try {
					t.checkAllUnique( [ ...t.rows, ...kept, row ] );
					kept.push( row );
				} catch ( e ) {
					if ( e.code !== 1062 ) {
						throw e;
					}
				}
			} );
		} else {
			t.checkAllUnique( [ ...t.rows, ...added ] );
		}
		t.rows = [ ...t.rows, ...kept ];
		t.auto = next;
		const many = added.length > 1 ? `Records: ${ added.length }  Duplicates: ${ added.length - kept.length }  Warnings: 0` : '';
		return { ...this.ok( kept.length, many ), insertId: firstId };
	}

	/** Rows picked by WHERE / ORDER BY / LIMIT: [ row by source ]. */
	pick( plan ) {
		const hits = [];
		plan.join.run( null, ( c ) => {
			hits.push( { r: c.r.slice(), up: null, keys: plan.keys.map( ( k ) => k.fn( c ) ) } );
		} );
		if ( plan.keys.length ) {
			hits.sort( ( a, b ) => {
				for ( let i = 0; i < plan.keys.length; i++ ) {
					const d = order( a.keys[ i ], b.keys[ i ] );
					if ( d ) {
						return plan.keys[ i ].desc ? -d : d;
					}
				}
				return 0;
			} );
		}
		return plan.q.limit === null ? hits : hits.slice( 0, plan.q.limit );
	}

	update( ast ) {
		const plan = planChange( this, ast );
		const changes = new Map(); // table → Map( old row → new row )
		const matched = new Set();
		this.pick( plan ).forEach( ( c ) => {
			plan.set.forEach( ( s ) => {
				const old = c.r[ s.i ];
				if ( ! old ) {
					return;
				}
				matched.add( old );
				const table = plan.S.src[ s.i ].table;
				const map = changes.get( table ) || changes.set( table, new Map() ).get( table );
				const row = map.get( old ) || old.slice();
				// Later assignments see earlier ones, like MySQL.
				const now = { r: c.r.slice(), up: null };
				now.r[ s.i ] = row;
				const v = store( s.fn( now ), table.cols[ s.c ], 1 );
				row[ s.c ] = v;
				map.set( old, row );
			} );
		} );
		let changed = 0;
		const next = new Map();
		changes.forEach( ( map, table ) => {
			const rows = table.rows.map( ( row ) => {
				const to = map.get( row );
				if ( ! to || to.every( ( v, i ) => v === row[ i ] || ( v !== null && row[ i ] !== null && toStr( v ) === toStr( row[ i ] ) && cmp( v, row[ i ] ) === 0 ) ) ) {
					return row;
				}
				changed++;
				return to;
			} );
			table.checkAllUnique( rows );
			next.set( table, rows );
		} );
		next.forEach( ( rows, table ) => ( table.rows = rows ) );
		return this.ok( changed, `Rows matched: ${ matched.size }  Changed: ${ changed }  Warnings: 0` );
	}

	remove( ast ) {
		const plan = planChange( this, ast );
		const { src } = plan.S;
		const targets = ast.targets
			? ast.targets.map( ( name ) => {
				const i = src.findIndex( ( s ) => s.alias.toLowerCase() === name.toLowerCase() );
				if ( i < 0 ) {
					throw new SqlError( 1109, '42S02', `Unknown table '${ name }' in MULTI DELETE` );
				}
				return i;
			} )
			: [ 0 ];
		const gone = new Set();
		this.pick( plan ).forEach( ( c ) => targets.forEach( ( i ) => c.r[ i ] && gone.add( c.r[ i ] ) ) );
		targets.forEach( ( i ) => {
			const { table } = src[ i ];
			table.rows = table.rows.filter( ( row ) => ! gone.has( row ) );
		} );
		return this.ok( gone.size );
	}
}
