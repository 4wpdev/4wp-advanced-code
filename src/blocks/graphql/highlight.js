/**
 * Small tokenizers for GraphQL and JSON (no Highlight.js dependency).
 */

function esc( value ) {
	return String( value )
		.replace( /&/g, '&amp;' )
		.replace( /</g, '&lt;' )
		.replace( />/g, '&gt;' );
}

function span( cls, text ) {
	return `<span class="forwp-ac-gql-t-${ cls }">${ esc( text ) }</span>`;
}

const GQL_KEYWORDS = new Set( [
	'query',
	'mutation',
	'subscription',
	'fragment',
	'on',
	'true',
	'false',
	'null',
] );

const GQL_TOKEN =
	/("""[\s\S]*?(?:"""|$)|"(?:[^"\\\n]|\\.)*"?)|(#[^\n]*)|(\$[_A-Za-z][_0-9A-Za-z]*)|(@[_A-Za-z][_0-9A-Za-z]*)|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([_A-Za-z][_0-9A-Za-z]*)(\s*:)?|(\.\.\.)|([{}()[\]!=:|&])/g;

/**
 * @param {string} source GraphQL source.
 * @return {string} HTML.
 */
export function highlightGraphql( source ) {
	let out = '';
	let last = 0;
	let prevWord = '';
	GQL_TOKEN.lastIndex = 0;
	let m;
	while ( ( m = GQL_TOKEN.exec( source ) ) !== null ) {
		out += esc( source.slice( last, m.index ) );
		last = GQL_TOKEN.lastIndex;
		const [ whole, str, comment, variable, directive, num, word, colon, spread, punct ] = m;
		if ( str ) {
			out += span( 'string', str );
		} else if ( comment ) {
			out += span( 'comment', comment );
		} else if ( variable ) {
			out += span( 'variable', variable );
		} else if ( directive ) {
			out += span( 'directive', directive );
		} else if ( num ) {
			out += span( 'number', num );
		} else if ( word ) {
			let cls = 'field';
			if ( GQL_KEYWORDS.has( word ) ) {
				cls = 'keyword';
			} else if ( colon ) {
				cls = 'attr';
			} else if ( /^[A-Z]/.test( word ) ) {
				cls = /^[A-Z][A-Z0-9_]+$/.test( word ) && prevWord !== 'on' ? 'enum' : 'type';
			} else if ( prevWord === 'query' || prevWord === 'mutation' || prevWord === 'fragment' ) {
				cls = 'def';
			}
			out += span( cls, word ) + ( colon ? esc( colon ) : '' );
			prevWord = word;
			continue;
		} else if ( spread ) {
			out += span( 'punct', spread );
		} else if ( punct ) {
			out += span( 'punct', punct );
		} else {
			out += esc( whole );
		}
		prevWord = '';
	}
	out += esc( source.slice( last ) );
	return out;
}

const JSON_TOKEN = /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g;

/**
 * @param {string} source JSON text.
 * @return {string} HTML.
 */
export function highlightJson( source ) {
	return esc( source ).replace(
		JSON_TOKEN,
		( whole, str, colon, num, lit ) => {
			if ( str ) {
				return colon
					? `<span class="forwp-ac-gql-t-attr">${ str }</span>${ colon }`
					: `<span class="forwp-ac-gql-t-string">${ str }</span>`;
			}
			if ( num ) {
				return `<span class="forwp-ac-gql-t-number">${ num }</span>`;
			}
			return `<span class="forwp-ac-gql-t-keyword">${ lit }</span>`;
		}
	);
}
