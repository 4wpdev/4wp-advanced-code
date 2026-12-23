/**
 * Small SQL tokenizer for the editor overlay.
 */

const KEYWORDS = new Set(
	( 'SELECT FROM WHERE JOIN LEFT RIGHT INNER OUTER CROSS ON USING AS AND OR NOT IN IS NULL LIKE REGEXP BETWEEN EXISTS GROUP BY ORDER HAVING LIMIT OFFSET ' +
		'DISTINCT UNION ALL ASC DESC CASE WHEN THEN ELSE END WITH INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE INDEX UNIQUE KEY PRIMARY ALTER ADD DROP COLUMN ' +
		'RENAME TO TRUNCATE EXPLAIN DESCRIBE SHOW TABLES COLUMNS STATUS INTERVAL DAY MONTH YEAR HOUR MINUTE WEEK START TRANSACTION BEGIN COMMIT ROLLBACK DEFAULT AFTER FORCE IGNORE USE ANALYZE TRUE FALSE DIV' ).split( ' ' )
);

const TOKEN = /(--(?=\s|$)[^\n]*|#[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|('(?:[^'\\]|\\[\s\S]|'')*'?|"(?:[^"\\]|\\[\s\S])*"?)|(`[^`]*`?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][\w$]*)(\()?/g;

const esc = ( value ) => value.replace( /&/g, '&amp;' ).replace( /</g, '&lt;' ).replace( />/g, '&gt;' );
const span = ( cls, text ) => `<span class="forwp-ac-gql-t-${ cls }">${ esc( text ) }</span>`;

/**
 * @param {string} source SQL.
 * @return {string} HTML.
 */
export function highlightSql( source ) {
	let out = '';
	let last = 0;
	for ( const m of source.matchAll( TOKEN ) ) {
		out += esc( source.slice( last, m.index ) );
		last = m.index + m[ 0 ].length;
		const [ , comment, string, quoted, number, word, paren ] = m;
		if ( comment ) {
			out += span( 'comment', comment );
		} else if ( string ) {
			out += span( 'string', string );
		} else if ( quoted ) {
			out += span( 'field', quoted );
		} else if ( number ) {
			out += span( 'number', number );
		} else if ( KEYWORDS.has( word.toUpperCase() ) ) {
			out += span( 'keyword', word ) + ( paren || '' );
		} else {
			out += span( paren ? 'def' : 'field', word ) + ( paren || '' );
		}
	}
	return out + esc( source.slice( last ) );
}
