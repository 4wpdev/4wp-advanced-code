/**
 * SQL Terminal — tokenizer and parser for the MySQL subset used in lessons.
 *
 * Syntax errors carry the MySQL code and the usual "near '…' at line N" text.
 */

export class SqlError extends Error {
	/**
	 * @param {number|null} code    MySQL error number; null = limit of the simulator.
	 * @param {string}      state   SQLSTATE.
	 * @param {string}      message Text.
	 * @param {number}      line    Line in the editor (1-based), 0 = unknown.
	 */
	constructor( code, state, message, line = 0 ) {
		super( message );
		this.code = code;
		this.state = state;
		this.line = line;
	}
}

export const unsupported = ( what, line = 0 ) =>
	new SqlError( null, '', `${ what } is valid SQL or MySQL, but this training terminal does not support it.`, line );

const RESERVED = new Set(
	( 'ADD ALL ALTER ANALYZE AND AS ASC BETWEEN BY CASE CHANGE COLUMN CREATE CROSS DEFAULT DELETE DESC DESCRIBE DISTINCT DIV DROP ELSE ' +
		'EXISTS EXPLAIN FALSE FOR FROM GROUP HAVING IF IN INDEX INNER INSERT INTERVAL INTO IS JOIN KEY LEFT LIKE LIMIT MOD NATURAL NOT NULL ON OR ' +
		'ORDER OUTER PRIMARY REGEXP RENAME REPLACE RIGHT RLIKE SELECT SET SHOW TABLE THEN TO TRUE UNION UNIQUE UPDATE USE USING VALUES WHEN WHERE WINDOW WITH XOR OVER' ).split( ' ' )
);

const TOKEN =
	/(\s+|--(?=\s|$)[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/)|(`(?:[^`]|``)+`)|('(?:[^'\\]|\\[\s\S]|'')*'|"(?:[^"\\]|\\[\s\S]|"")*")|(\d+\.\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|\d+(?:[eE][+-]?\d+)?(?![A-Za-z_$]))|([A-Za-z_$\u0080-\uffff0-9][\w$\u0080-\uffff]*)|(<=>|<>|!=|<=|>=|:=|\|\||&&|[-+*\/%=<>(),.;!@~^&|])/y;

const ESC = { n: '\n', t: '\t', r: '\r', 0: '\0', b: '\b', Z: '\x1a' };

function unquote( raw ) {
	const q = raw[ 0 ];
	return raw
		.slice( 1, -1 )
		.split( q + q )
		.join( q )
		// \% and \_ keep the backslash: they are LIKE escapes.
		.replace( /\\([\s\S])/g, ( m, ch ) => ( ch === '%' || ch === '_' ? m : ESC[ ch ] ?? ch ) );
}

function lineAt( source, pos ) {
	return source.slice( 0, pos ).split( '\n' ).length;
}

function syntaxError( source, pos, end = source.length ) {
	const near = source.slice( pos, end ).trim().slice( 0, 80 );
	// MySQL counts lines from the start of the statement; the editor marks the real line.
	const line = lineAt( source, pos );
	return new SqlError(
		1064,
		'42000',
		`You have an error in your SQL syntax; check the manual that corresponds to your MySQL server version for the right syntax to use near '${ near }' at line ${ line }`,
		line
	);
}

export function tokenize( source ) {
	const tokens = [];
	TOKEN.lastIndex = 0;
	while ( TOKEN.lastIndex < source.length ) {
		const pos = TOKEN.lastIndex;
		const m = TOKEN.exec( source );
		if ( ! m ) {
			throw syntaxError( source, pos );
		}
		const end = TOKEN.lastIndex;
		if ( m[ 1 ] ) {
			continue;
		}
		if ( m[ 2 ] ) {
			tokens.push( { t: 'id', v: m[ 2 ].slice( 1, -1 ).replace( /``/g, '`' ), q: true, pos, end } );
		} else if ( m[ 3 ] ) {
			tokens.push( { t: 'str', v: unquote( m[ 3 ] ), pos, end } );
		} else if ( m[ 4 ] ) {
			tokens.push( { t: 'num', v: m[ 4 ], pos, end } );
		} else if ( m[ 5 ] ) {
			tokens.push( { t: 'id', v: m[ 5 ], u: m[ 5 ].toUpperCase(), pos, end } );
		} else {
			tokens.push( { t: 'op', v: m[ 6 ], pos, end } );
		}
	}
	return tokens;
}

/**
 * Split the editor text into statements.
 *
 * @param {string} source Editor text.
 * @return {Array<{tokens: Object[], text: string}>} Statements.
 */
export function split( source ) {
	const out = [];
	let cur = [];
	const push = () => {
		if ( cur.length ) {
			out.push( { tokens: cur, text: source.slice( cur[ 0 ].pos, cur[ cur.length - 1 ].end ) } );
		}
		cur = [];
	};
	tokenize( source ).forEach( ( tok ) => ( tok.t === 'op' && tok.v === ';' ? push() : cur.push( tok ) ) );
	push();
	return out;
}

class Parser {
	constructor( source, tokens ) {
		this.s = source;
		this.k = tokens;
		this.i = 0;
		this.stop = tokens[ tokens.length - 1 ].end;
	}

	get tok() {
		return this.k[ this.i ] || { t: 'end', v: '', pos: this.stop, end: this.stop };
	}

	line() {
		return lineAt( this.s, this.tok.pos );
	}

	fail() {
		throw syntaxError( this.s, this.tok.pos, this.stop );
	}

	is( word, offset = 0 ) {
		const tok = this.k[ this.i + offset ];
		return Boolean( tok && tok.t === 'id' && ! tok.q && tok.u === word );
	}

	kw( ...words ) {
		if ( ! words.every( ( w, n ) => this.is( w, n ) ) ) {
			return false;
		}
		this.i += words.length;
		return true;
	}

	need( ...words ) {
		words.forEach( ( w ) => this.kw( w ) || this.fail() );
	}

	isOp( v, offset = 0 ) {
		const tok = this.k[ this.i + offset ];
		return Boolean( tok && tok.t === 'op' && tok.v === v );
	}

	op( v ) {
		if ( ! this.isOp( v ) ) {
			return false;
		}
		this.i++;
		return true;
	}

	needOp( v ) {
		return this.op( v ) || this.fail();
	}

	name() {
		const tok = this.tok;
		if ( tok.t !== 'id' || ( ! tok.q && ( RESERVED.has( tok.u ) || /^\d+$/.test( tok.v ) ) ) ) {
			this.fail();
		}
		this.i++;
		return tok.v;
	}

	/** After a dot any word is a name. */
	member() {
		const tok = this.tok;
		if ( tok.t !== 'id' ) {
			this.fail();
		}
		this.i++;
		return tok.v;
	}

	list( fn ) {
		const out = [ fn() ];
		while ( this.op( ',' ) ) {
			out.push( fn() );
		}
		return out;
	}

	int() {
		const tok = this.tok;
		if ( tok.t !== 'num' || ! /^\d+$/.test( tok.v ) ) {
			this.fail();
		}
		this.i++;
		return Number( tok.v );
	}

	tableName() {
		const line = this.line();
		let name = this.name();
		let schema = null;
		if ( this.op( '.' ) ) {
			schema = name;
			name = this.member();
		}
		return { schema, name, line };
	}

	alias() {
		if ( this.kw( 'AS' ) ) {
			if ( this.tok.t === 'str' ) {
				return this.k[ this.i++ ].v;
			}
			return this.name();
		}
		const tok = this.tok;
		if ( tok.t === 'id' && ( tok.q || ! RESERVED.has( tok.u ) ) ) {
			this.i++;
			return tok.v;
		}
		return null;
	}

	// ----- Statements -----
	statement() {
		const node = this.dispatch();
		if ( this.tok.t !== 'end' ) {
			this.fail();
		}
		return node;
	}

	dispatch() {
		if ( this.is( 'EXPLAIN' ) || ( ( this.is( 'DESCRIBE' ) || this.is( 'DESC' ) ) && /^(SELECT|WITH|UPDATE|DELETE|INSERT)$/.test( this.k[ this.i + 1 ]?.u || '' ) ) ) {
			const line = this.line();
			this.i++;
			if ( this.is( 'ANALYZE' ) || this.is( 'FORMAT' ) ) {
				throw unsupported( `EXPLAIN ${ this.tok.u }`, line );
			}
			if ( this.is( 'SELECT' ) || this.is( 'WITH' ) || this.is( 'UPDATE' ) || this.is( 'DELETE' ) || this.isOp( '(' ) ) {
				return { type: 'explain', q: this.dispatch() };
			}
			return { type: 'columns', table: this.tableName() };
		}
		if ( this.is( 'SELECT' ) || this.is( 'WITH' ) || this.isOp( '(' ) ) {
			return this.query();
		}
		const line = this.line();
		if ( this.kw( 'DESCRIBE' ) || this.kw( 'DESC' ) ) {
			return { type: 'columns', table: this.tableName() };
		}
		if ( this.kw( 'SHOW' ) ) {
			return this.show( line );
		}
		if ( this.kw( 'INSERT' ) ) {
			return this.insert();
		}
		if ( this.kw( 'UPDATE' ) ) {
			return this.update();
		}
		if ( this.kw( 'DELETE' ) ) {
			return this.remove();
		}
		if ( this.kw( 'CREATE' ) ) {
			return this.create( line );
		}
		if ( this.kw( 'ALTER', 'TABLE' ) ) {
			return this.alter( line );
		}
		if ( this.kw( 'DROP' ) ) {
			if ( this.kw( 'INDEX' ) ) {
				const index = this.name();
				this.need( 'ON' );
				return { type: 'alter', table: this.tableName(), ops: [ { op: 'dropIndex', name: index } ] };
			}
			this.need( 'TABLE' );
			const ifExists = this.kw( 'IF', 'EXISTS' );
			return { type: 'drop', ifExists, tables: this.list( () => this.tableName() ) };
		}
		if ( this.kw( 'TRUNCATE' ) ) {
			this.kw( 'TABLE' );
			return { type: 'truncate', table: this.tableName() };
		}
		if ( this.kw( 'RENAME', 'TABLE' ) ) {
			return {
				type: 'rename',
				pairs: this.list( () => {
					const from = this.tableName();
					this.need( 'TO' );
					return [ from, this.tableName() ];
				} ),
			};
		}
		if ( this.kw( 'START', 'TRANSACTION' ) || this.kw( 'BEGIN' ) ) {
			return { type: 'begin' };
		}
		if ( this.kw( 'COMMIT' ) ) {
			return { type: 'commit' };
		}
		if ( this.kw( 'ROLLBACK' ) ) {
			return { type: 'rollback' };
		}
		if ( this.kw( 'ANALYZE', 'TABLE' ) ) {
			return { type: 'analyze', tables: this.list( () => this.tableName() ) };
		}
		if ( /^(USE|SET|REPLACE|LOCK|UNLOCK|GRANT|REVOKE|CALL|OPTIMIZE|CHECK|REPAIR|ALTER|FLUSH|KILL|LOAD|PREPARE|EXECUTE)$/.test( this.tok.u || '' ) ) {
			throw unsupported( this.tok.u, line );
		}
		return this.fail();
	}

	show( line ) {
		this.kw( 'FULL' );
		const like = () => ( this.kw( 'LIKE' ) ? this.string() : null );
		if ( this.kw( 'TABLES' ) ) {
			return { type: 'tables', like: like() };
		}
		if ( this.kw( 'TABLE', 'STATUS' ) ) {
			return { type: 'status', like: like() };
		}
		if ( this.kw( 'CREATE', 'TABLE' ) ) {
			return { type: 'showCreate', table: this.tableName() };
		}
		if ( this.kw( 'INDEX' ) || this.kw( 'INDEXES' ) || this.kw( 'KEYS' ) ) {
			if ( ! this.kw( 'FROM' ) ) {
				this.need( 'IN' );
			}
			return { type: 'indexes', table: this.tableName() };
		}
		if ( this.kw( 'COLUMNS' ) || this.kw( 'FIELDS' ) ) {
			if ( ! this.kw( 'FROM' ) ) {
				this.need( 'IN' );
			}
			return { type: 'columns', table: this.tableName() };
		}
		if ( /^(DATABASES|VARIABLES|STATUS|PROCESSLIST|WARNINGS|ERRORS|GRANTS|ENGINE|ENGINES|PROFILES)$/.test( this.tok.u || '' ) ) {
			throw unsupported( `SHOW ${ this.tok.u }`, line );
		}
		return this.fail();
	}

	string() {
		if ( this.tok.t !== 'str' ) {
			this.fail();
		}
		return this.k[ this.i++ ].v;
	}

	insert() {
		const ignore = this.kw( 'IGNORE' );
		this.kw( 'INTO' );
		const table = this.tableName();
		let cols = null;
		if ( this.isOp( '(' ) && ! this.is( 'SELECT', 1 ) ) {
			this.needOp( '(' );
			cols = this.list( () => this.name() );
			this.needOp( ')' );
		}
		if ( this.kw( 'VALUES' ) || this.kw( 'VALUE' ) ) {
			const rows = this.list( () => {
				this.needOp( '(' );
				const row = this.list( () => ( this.kw( 'DEFAULT' ) ? { k: 'default' } : this.expr() ) );
				this.needOp( ')' );
				return row;
			} );
			if ( this.is( 'ON' ) ) {
				throw unsupported( 'ON DUPLICATE KEY UPDATE', this.line() );
			}
			return { type: 'insert', ignore, table, cols, rows };
		}
		if ( this.is( 'SELECT' ) || this.is( 'WITH' ) ) {
			return { type: 'insert', ignore, table, cols, q: this.query() };
		}
		return this.fail();
	}

	update() {
		const from = this.from();
		this.need( 'SET' );
		const set = this.list( () => {
			const col = this.primary();
			if ( col.k !== 'col' ) {
				this.fail();
			}
			this.needOp( '=' );
			return [ col, this.expr() ];
		} );
		return { type: 'update', from, set, ...this.tail() };
	}

	remove() {
		let targets = null;
		if ( ! this.kw( 'FROM' ) ) {
			targets = this.list( () => {
				const t = this.name();
				if ( this.op( '.' ) ) {
					this.needOp( '*' );
				}
				return t;
			} );
			this.need( 'FROM' );
		}
		return { type: 'delete', targets, from: this.from(), ...this.tail() };
	}

	/** WHERE / ORDER BY / LIMIT of UPDATE and DELETE. */
	tail() {
		return {
			where: this.kw( 'WHERE' ) ? this.expr() : null,
			order: this.kw( 'ORDER', 'BY' ) ? this.orderList() : [],
			limit: this.kw( 'LIMIT' ) ? this.int() : null,
			offset: 0,
		};
	}

	// ----- DDL -----
	create( line ) {
		const unique = this.kw( 'UNIQUE' );
		if ( this.kw( 'INDEX' ) ) {
			const name = this.name();
			this.need( 'ON' );
			const table = this.tableName();
			return { type: 'alter', table, ops: [ { op: 'addIndex', index: { name, unique, parts: this.indexParts() } } ] };
		}
		if ( this.is( 'TEMPORARY' ) || this.is( 'VIEW' ) || this.is( 'DATABASE' ) || this.is( 'FULLTEXT' ) || this.is( 'TRIGGER' ) || this.is( 'PROCEDURE' ) || this.is( 'FUNCTION' ) ) {
			throw unsupported( `CREATE ${ this.tok.u }`, line );
		}
		this.need( 'TABLE' );
		const ifNotExists = this.kw( 'IF', 'NOT', 'EXISTS' );
		const table = this.tableName();
		if ( ! this.isOp( '(' ) ) {
			throw unsupported( 'CREATE TABLE … SELECT / LIKE', line );
		}
		this.needOp( '(' );
		const cols = [];
		const indexes = [];
		this.list( () => {
			const index = this.indexDef();
			if ( index ) {
				indexes.push( index );
				return;
			}
			const col = this.column();
			cols.push( col );
			if ( col.key ) {
				indexes.push( { name: col.key === 'PRI' ? 'PRIMARY' : col.name, unique: true, parts: [ { name: col.name, len: null } ] } );
			}
		} );
		this.needOp( ')' );
		let engine = 'InnoDB';
		while ( this.tok.t !== 'end' ) {
			if ( this.kw( 'ENGINE' ) ) {
				this.op( '=' );
				engine = this.member();
			} else {
				this.i++;
			}
		}
		return { type: 'create', table, ifNotExists, cols, indexes, engine };
	}

	indexParts() {
		this.needOp( '(' );
		const parts = this.list( () => {
			const name = this.name();
			let len = null;
			if ( this.op( '(' ) ) {
				len = this.int();
				this.needOp( ')' );
			}
			if ( ! this.kw( 'ASC' ) && this.is( 'DESC' ) ) {
				throw unsupported( 'A descending index', this.line() );
			}
			return { name, len };
		} );
		this.needOp( ')' );
		return parts;
	}

	indexDef() {
		if ( this.kw( 'PRIMARY', 'KEY' ) ) {
			return { name: 'PRIMARY', unique: true, parts: this.indexParts() };
		}
		const unique = this.kw( 'UNIQUE' );
		if ( this.kw( 'KEY' ) || this.kw( 'INDEX' ) || unique ) {
			const name = this.isOp( '(' ) ? null : this.name();
			const parts = this.indexParts();
			return { name: name || parts[ 0 ].name, unique, parts };
		}
		if ( this.is( 'FULLTEXT' ) || this.is( 'CONSTRAINT' ) || this.is( 'FOREIGN' ) || this.is( 'SPATIAL' ) ) {
			throw unsupported( this.tok.u, this.line() );
		}
		return null;
	}

	column() {
		const name = this.name();
		const base = this.member().toLowerCase();
		const args = [];
		if ( this.op( '(' ) ) {
			this.list( () => args.push( this.k[ this.i++ ]?.v ) );
			this.needOp( ')' );
		}
		const col = { name, base, args, unsigned: false, nullable: true, def: null, auto: false, key: null };
		for ( ;; ) {
			if ( this.kw( 'UNSIGNED' ) ) {
				col.unsigned = true;
			} else if ( this.kw( 'CHARACTER', 'SET' ) || this.kw( 'COLLATE' ) || this.kw( 'CHARSET' ) ) {
				this.member();
			} else if ( this.kw( 'NOT', 'NULL' ) ) {
				col.nullable = false;
			} else if ( this.kw( 'NULL' ) ) {
				col.nullable = true;
			} else if ( this.kw( 'DEFAULT' ) ) {
				const e = this.unary();
				if ( e.k === 'num' || e.k === 'str' ) {
					col.def = e.v;
				} else if ( e.k === 'un' && e.a.k === 'num' ) {
					col.def = `-${ e.a.v }`;
				} else if ( e.k !== 'null' ) {
					col.defNow = true;
				}
			} else if ( this.kw( 'AUTO_INCREMENT' ) ) {
				col.auto = true;
			} else if ( this.kw( 'PRIMARY', 'KEY' ) ) {
				col.key = 'PRI';
				col.nullable = false;
			} else if ( this.kw( 'UNIQUE' ) ) {
				this.kw( 'KEY' );
				col.key = 'UNI';
			} else if ( this.kw( 'COMMENT' ) ) {
				this.string();
			} else {
				return col;
			}
		}
	}

	alter() {
		const table = this.tableName();
		const ops = this.list( () => {
			if ( this.kw( 'ADD' ) ) {
				const index = this.indexDef();
				if ( index ) {
					return { op: 'addIndex', index };
				}
				this.kw( 'COLUMN' );
				const col = this.column();
				let after = null;
				if ( this.kw( 'AFTER' ) ) {
					after = this.name();
				}
				return { op: 'addColumn', col, after };
			}
			if ( this.kw( 'DROP' ) ) {
				if ( this.kw( 'INDEX' ) || this.kw( 'KEY' ) ) {
					return { op: 'dropIndex', name: this.name() };
				}
				if ( this.kw( 'PRIMARY', 'KEY' ) ) {
					return { op: 'dropIndex', name: 'PRIMARY' };
				}
				this.kw( 'COLUMN' );
				return { op: 'dropColumn', name: this.name() };
			}
			if ( this.kw( 'ENGINE' ) ) {
				this.op( '=' );
				return { op: 'engine', name: this.member() };
			}
			if ( this.kw( 'RENAME' ) ) {
				if ( this.is( 'COLUMN' ) || this.is( 'INDEX' ) ) {
					throw unsupported( `ALTER TABLE … RENAME ${ this.tok.u }`, this.line() );
				}
				if ( ! this.kw( 'TO' ) ) {
					this.kw( 'AS' );
				}
				return { op: 'rename', to: this.tableName() };
			}
			if ( /^(MODIFY|CHANGE|CONVERT|ORDER|PARTITION|AUTO_INCREMENT|ALTER)$/.test( this.tok.u || '' ) ) {
				throw unsupported( `ALTER TABLE … ${ this.tok.u }`, this.line() );
			}
			return this.fail();
		} );
		return { type: 'alter', table, ops };
	}

	// ----- Queries -----
	query() {
		let ctes = null;
		if ( this.kw( 'WITH' ) ) {
			if ( this.is( 'RECURSIVE' ) ) {
				throw unsupported( 'WITH RECURSIVE', this.line() );
			}
			ctes = this.list( () => {
				const name = this.name();
				let cols = null;
				if ( this.op( '(' ) ) {
					cols = this.list( () => this.name() );
					this.needOp( ')' );
				}
				this.need( 'AS' );
				this.needOp( '(' );
				const q = this.query();
				this.needOp( ')' );
				return { name, cols, q };
			} );
		}
		const parts = [ this.queryPart() ];
		const all = [];
		while ( this.kw( 'UNION' ) ) {
			const isAll = this.kw( 'ALL' );
			if ( ! isAll ) {
				this.kw( 'DISTINCT' );
			}
			all.push( isAll );
			parts.push( this.queryPart() );
		}
		let q = parts[ 0 ];
		if ( parts.length > 1 ) {
			// ORDER BY / LIMIT after the last part belong to the whole UNION.
			const last = parts[ parts.length - 1 ];
			q = { type: 'union', parts, all, order: [], limit: null, offset: 0 };
			if ( ! last.paren ) {
				[ 'order', 'limit', 'offset' ].forEach( ( key ) => {
					q[ key ] = last[ key ];
					last[ key ] = key === 'order' ? [] : key === 'limit' ? null : 0;
				} );
			}
		}
		if ( parts.length > 1 || q.paren ) {
			if ( this.kw( 'ORDER', 'BY' ) ) {
				q.order = this.orderList();
			}
			this.limit( q );
		}
		if ( ctes ) {
			q.ctes = ctes;
		}
		return q;
	}

	queryPart() {
		if ( this.op( '(' ) ) {
			const q = this.query();
			this.needOp( ')' );
			q.paren = true;
			return q;
		}
		return this.select();
	}

	orderList() {
		return this.list( () => {
			const e = this.expr();
			const desc = this.kw( 'DESC' );
			if ( ! desc ) {
				this.kw( 'ASC' );
			}
			return { e, desc };
		} );
	}

	limit( q ) {
		if ( ! this.kw( 'LIMIT' ) ) {
			return;
		}
		q.limit = this.int();
		if ( this.op( ',' ) ) {
			q.offset = q.limit;
			q.limit = this.int();
		} else if ( this.kw( 'OFFSET' ) ) {
			q.offset = this.int();
		}
	}

	select() {
		this.need( 'SELECT' );
		const q = { type: 'select', distinct: false, items: [], from: [], where: null, group: [], having: null, order: [], limit: null, offset: 0 };
		if ( this.kw( 'DISTINCT' ) ) {
			q.distinct = true;
		} else {
			this.kw( 'ALL' );
		}
		this.kw( 'SQL_NO_CACHE' );
		q.items = this.list( () => {
			if ( this.op( '*' ) ) {
				return { star: true, table: null };
			}
			if ( this.tok.t === 'id' && this.isOp( '.', 1 ) && this.isOp( '*', 2 ) ) {
				const table = this.name();
				this.i += 2;
				return { star: true, table };
			}
			const start = this.tok.pos;
			const e = this.expr();
			const text = this.s.slice( start, this.k[ this.i - 1 ].end );
			const alias = this.alias();
			return { e, alias, label: alias ?? ( e.k === 'col' ? e.n : e.k === 'str' ? e.v : text ) };
		} );
		if ( this.is( 'INTO' ) ) {
			throw unsupported( 'SELECT … INTO', this.line() );
		}
		if ( this.kw( 'FROM' ) ) {
			q.from = this.from();
		}
		if ( this.kw( 'WHERE' ) ) {
			q.where = this.expr();
		}
		if ( this.kw( 'GROUP', 'BY' ) ) {
			q.group = this.list( () => this.expr() );
			if ( this.is( 'WITH' ) ) {
				throw unsupported( 'GROUP BY … WITH ROLLUP', this.line() );
			}
		}
		if ( this.kw( 'HAVING' ) ) {
			q.having = this.expr();
		}
		if ( this.is( 'WINDOW' ) ) {
			throw unsupported( 'A window function', this.line() );
		}
		if ( this.kw( 'ORDER', 'BY' ) ) {
			q.order = this.orderList();
		}
		this.limit( q );
		if ( this.is( 'FOR' ) ) {
			throw unsupported( 'SELECT … FOR UPDATE', this.line() );
		}
		return q;
	}

	/** Flat list of sources: { join: null|inner|left|right, on, using, table|q, alias }. */
	from() {
		const out = [];
		const source = ( join ) => {
			const src = { join, on: null, using: null };
			if ( this.op( '(' ) ) {
				if ( ! this.is( 'SELECT' ) && ! this.is( 'WITH' ) && ! this.isOp( '(' ) ) {
					throw unsupported( 'A nested join in parentheses', this.line() );
				}
				src.q = this.query();
				this.needOp( ')' );
				src.alias = this.alias();
				if ( ! src.alias ) {
					throw new SqlError( 1248, '42000', 'Every derived table must have its own alias', this.line() );
				}
			} else {
				src.table = this.tableName();
				src.alias = this.alias() || src.table.name;
				if ( ( this.is( 'USE' ) || this.is( 'FORCE' ) || this.is( 'IGNORE' ) ) && ( this.is( 'INDEX', 1 ) || this.is( 'KEY', 1 ) ) ) {
					const hint = this.tok.u;
					this.i += 2;
					this.needOp( '(' );
					src.hint = { type: hint, names: this.list( () => ( this.kw( 'PRIMARY' ) ? 'PRIMARY' : this.name() ) ) };
					this.needOp( ')' );
				}
			}
			out.push( src );
			return src;
		};
		source( null );
		for ( ;; ) {
			if ( this.op( ',' ) ) {
				source( 'inner' );
				continue;
			}
			if ( this.is( 'NATURAL' ) || this.is( 'STRAIGHT_JOIN' ) ) {
				throw unsupported( `${ this.tok.u } join`, this.line() );
			}
			let join = null;
			if ( this.kw( 'LEFT' ) ) {
				join = 'left';
				this.kw( 'OUTER' );
			} else if ( this.kw( 'RIGHT' ) ) {
				join = 'right';
				this.kw( 'OUTER' );
			} else if ( this.kw( 'INNER' ) || this.kw( 'CROSS' ) ) {
				join = 'inner';
			}
			if ( ! this.kw( 'JOIN' ) ) {
				if ( join ) {
					this.fail();
				}
				return out;
			}
			const src = source( join || 'inner' );
			if ( this.kw( 'ON' ) ) {
				src.on = this.expr();
			} else if ( this.kw( 'USING' ) ) {
				this.needOp( '(' );
				src.using = this.list( () => this.name() );
				this.needOp( ')' );
			} else if ( src.join !== 'inner' ) {
				this.fail();
			}
		}
	}

	// ----- Expressions -----
	expr() {
		let a = this.and();
		for ( ;; ) {
			if ( this.kw( 'OR' ) || this.op( '||' ) ) {
				a = { k: 'bin', op: 'OR', a, b: this.and() };
			} else if ( this.is( 'XOR' ) ) {
				throw unsupported( 'XOR', this.line() );
			} else {
				return a;
			}
		}
	}

	and() {
		let a = this.not();
		while ( this.kw( 'AND' ) || this.op( '&&' ) ) {
			a = { k: 'bin', op: 'AND', a, b: this.not() };
		}
		return a;
	}

	not() {
		if ( this.kw( 'NOT' ) ) {
			return { k: 'un', op: 'NOT', a: this.not() };
		}
		return this.compare();
	}

	compare() {
		let a = this.add();
		for ( ;; ) {
			const cmp = [ '=', '<=>', '<>', '!=', '<=', '>=', '<', '>' ].find( ( v ) => this.op( v ) );
			if ( cmp ) {
				if ( this.is( 'ALL' ) || this.is( 'ANY' ) || this.is( 'SOME' ) ) {
					throw unsupported( `${ cmp } ${ this.tok.u } (subquery)`, this.line() );
				}
				a = { k: 'bin', op: cmp === '!=' ? '<>' : cmp, a, b: this.add() };
				continue;
			}
			if ( this.kw( 'IS' ) ) {
				const not = this.kw( 'NOT' );
				if ( this.kw( 'NULL' ) ) {
					a = { k: 'isnull', a, not };
				} else {
					const v = this.kw( 'TRUE' ) ? 1 : this.kw( 'FALSE' ) ? 0 : this.fail();
					a = { k: 'istrue', a, v, not };
				}
				continue;
			}
			const at = this.i;
			const not = this.kw( 'NOT' );
			if ( this.kw( 'IN' ) ) {
				this.needOp( '(' );
				if ( this.is( 'SELECT' ) || this.is( 'WITH' ) ) {
					a = { k: 'in', a, q: this.query(), not };
				} else {
					a = { k: 'in', a, list: this.list( () => this.expr() ), not };
				}
				this.needOp( ')' );
			} else if ( this.kw( 'BETWEEN' ) ) {
				const lo = this.add();
				this.need( 'AND' );
				a = { k: 'between', a, lo, hi: this.add(), not };
			} else if ( this.kw( 'LIKE' ) ) {
				a = { k: 'like', a, b: this.add(), not };
				if ( this.is( 'ESCAPE' ) ) {
					throw unsupported( 'LIKE … ESCAPE', this.line() );
				}
			} else if ( this.kw( 'REGEXP' ) || this.kw( 'RLIKE' ) ) {
				a = { k: 'regexp', a, b: this.add(), not };
			} else {
				this.i = at;
				return a;
			}
		}
	}

	add() {
		let a = this.mul();
		for ( ;; ) {
			const op = this.op( '+' ) ? '+' : this.op( '-' ) ? '-' : null;
			if ( ! op ) {
				return a;
			}
			a = { k: 'bin', op, a, b: this.is( 'INTERVAL' ) ? this.interval() : this.mul() };
		}
	}

	mul() {
		let a = this.unary();
		for ( ;; ) {
			const op = this.op( '*' ) ? '*' : this.op( '/' ) ? '/' : this.op( '%' ) || this.kw( 'MOD' ) ? '%' : this.kw( 'DIV' ) ? 'DIV' : null;
			if ( ! op ) {
				return a;
			}
			a = { k: 'bin', op, a, b: this.unary() };
		}
	}

	unary() {
		if ( this.op( '-' ) ) {
			return { k: 'un', op: '-', a: this.unary() };
		}
		if ( this.op( '+' ) ) {
			return this.unary();
		}
		if ( this.op( '!' ) ) {
			return { k: 'un', op: 'NOT', a: this.unary() };
		}
		if ( this.kw( 'BINARY' ) ) {
			throw unsupported( 'The BINARY operator', this.line() );
		}
		return this.primary();
	}

	interval() {
		this.need( 'INTERVAL' );
		const v = this.add();
		const unit = this.member().toUpperCase();
		if ( ! /^(SECOND|MINUTE|HOUR|DAY|WEEK|MONTH|QUARTER|YEAR)$/.test( unit ) ) {
			this.i--;
			this.fail();
		}
		return { k: 'interval', v, unit };
	}

	primary() {
		const tok = this.tok;
		if ( tok.t === 'num' ) {
			this.i++;
			return { k: 'num', v: tok.v };
		}
		if ( tok.t === 'str' ) {
			this.i++;
			return { k: 'str', v: tok.v };
		}
		if ( this.op( '(' ) ) {
			if ( this.is( 'SELECT' ) || this.is( 'WITH' ) ) {
				const q = this.query();
				this.needOp( ')' );
				return { k: 'sub', q };
			}
			const e = this.expr();
			if ( this.isOp( ',' ) ) {
				throw unsupported( 'A row constructor (a, b)', this.line() );
			}
			this.needOp( ')' );
			return e;
		}
		if ( this.isOp( '@' ) ) {
			throw unsupported( 'A user or system variable (@…)', this.line() );
		}
		if ( tok.t !== 'id' ) {
			this.fail();
		}
		if ( ! tok.q ) {
			const e = this.keyword( tok );
			if ( e ) {
				return e;
			}
		}
		const line = this.line();
		const first = this.name();
		if ( ! tok.q && this.isOp( '(' ) ) {
			return this.call( first.toUpperCase(), line, first );
		}
		if ( ! this.op( '.' ) ) {
			return { k: 'col', t: null, n: first, line };
		}
		let table = first;
		let n = this.member();
		if ( this.op( '.' ) ) {
			table = n;
			n = this.member();
		}
		return { k: 'col', t: table, n, line };
	}

	keyword( tok ) {
		const line = this.line();
		if ( this.kw( 'NULL' ) ) {
			return { k: 'null' };
		}
		if ( this.kw( 'TRUE' ) ) {
			return { k: 'num', v: '1' };
		}
		if ( this.kw( 'FALSE' ) ) {
			return { k: 'num', v: '0' };
		}
		if ( this.kw( 'EXISTS' ) ) {
			this.needOp( '(' );
			const q = this.query();
			this.needOp( ')' );
			return { k: 'exists', q };
		}
		if ( this.kw( 'CASE' ) ) {
			const base = this.is( 'WHEN' ) ? null : this.expr();
			const when = [];
			while ( this.kw( 'WHEN' ) ) {
				const c = this.expr();
				this.need( 'THEN' );
				when.push( [ c, this.expr() ] );
			}
			const other = this.kw( 'ELSE' ) ? this.expr() : { k: 'null' };
			if ( ! when.length ) {
				this.fail();
			}
			this.need( 'END' );
			return { k: 'case', base, when, other };
		}
		if ( ( this.is( 'CAST' ) || this.is( 'CONVERT' ) ) && this.isOp( '(', 1 ) ) {
			const isCast = tok.u === 'CAST';
			this.i += 2;
			const a = this.expr();
			if ( isCast ) {
				this.need( 'AS' );
			} else {
				this.needOp( ',' );
			}
			const type = this.member().toUpperCase();
			const args = [];
			if ( this.op( '(' ) ) {
				this.list( () => args.push( this.int() ) );
				this.needOp( ')' );
			}
			this.kw( 'INTEGER' );
			this.needOp( ')' );
			if ( ! /^(SIGNED|UNSIGNED|DECIMAL|CHAR|DATE|DATETIME)$/.test( type ) ) {
				throw unsupported( `CAST(… AS ${ type })`, line );
			}
			return { k: 'cast', a, type, args };
		}
		if ( /^(LEFT|RIGHT|REPLACE|IF|MOD)$/.test( tok.u ) && this.isOp( '(', 1 ) ) {
			this.i++;
			return this.call( tok.u, line, tok.v );
		}
		if ( tok.u === 'CURRENT_TIMESTAMP' && ! this.isOp( '(', 1 ) ) {
			this.i++;
			return { k: 'fn', name: 'NOW', args: [], line };
		}
		if ( tok.u === 'INTERVAL' ) {
			return this.interval();
		}
		return null;
	}

	call( name, line, raw ) {
		this.needOp( '(' );
		const fn = { k: 'fn', name, raw, args: [], distinct: false, star: false, line };
		if ( this.op( '*' ) ) {
			fn.star = true;
		} else if ( ! this.isOp( ')' ) ) {
			fn.distinct = this.kw( 'DISTINCT' );
			fn.args = this.list( () => ( this.is( 'INTERVAL' ) ? this.interval() : this.expr() ) );
			if ( name === 'GROUP_CONCAT' ) {
				if ( this.kw( 'ORDER', 'BY' ) ) {
					fn.order = this.orderList();
				}
				fn.sep = this.kw( 'SEPARATOR' ) ? this.string() : ',';
			}
		}
		this.needOp( ')' );
		if ( this.is( 'OVER' ) ) {
			throw unsupported( 'A window function', line );
		}
		return fn;
	}
}

/**
 * @param {string} source    Editor text.
 * @param {Object} statement Item of split().
 * @return {Object} AST.
 */
export function parse( source, statement ) {
	return new Parser( source, statement.tokens ).statement();
}
