/**
 * Shared parts of the practice terminals (GraphQL, SQL): elements, storage, code editor.
 */

export function el( tag, className, text ) {
	const node = document.createElement( tag );
	if ( className ) {
		node.className = className;
	}
	if ( text !== undefined ) {
		node.textContent = text;
	}
	return node;
}

export function button( className, label, attrs = {} ) {
	const node = el( 'button', `forwp-ac-gql__btn ${ className || '' }`.trim(), label );
	node.type = 'button';
	Object.entries( attrs ).forEach( ( [ key, value ] ) => node.setAttribute( key, value ) );
	return node;
}

export function storageGet( key ) {
	try {
		return JSON.parse( window.sessionStorage.getItem( key ) || 'null' );
	} catch ( e ) {
		return null;
	}
}

export function storageSet( key, value ) {
	try {
		window.sessionStorage.setItem( key, JSON.stringify( value ) );
	} catch ( e ) {
		// Storage can be blocked; the app works without it.
	}
}

/**
 * Editor with line numbers and a highlighted overlay.
 *
 * @param {string}   lang      graphql | json | sql.
 * @param {string}   label     aria-label.
 * @param {Function} onRun     Ctrl/Cmd + Enter handler.
 * @param {Function} highlight Source → HTML with escaped text.
 */
export function createEditor( lang, label, onRun, highlight ) {
	const wrap = el( 'div', `forwp-ac-gql__editor forwp-ac-gql__editor--${ lang }` );
	const gutter = el( 'div', 'forwp-ac-gql__gutter' );
	gutter.setAttribute( 'aria-hidden', 'true' );
	const codeWrap = el( 'div', 'forwp-ac-gql__code-wrap' );
	const pre = el( 'pre', 'forwp-ac-gql__highlight' );
	pre.setAttribute( 'aria-hidden', 'true' );
	const code = el( 'code' );
	pre.appendChild( code );
	const textarea = el( 'textarea', 'forwp-ac-gql__code' );
	textarea.spellcheck = false;
	textarea.setAttribute( 'autocomplete', 'off' );
	textarea.setAttribute( 'autocapitalize', 'off' );
	textarea.setAttribute( 'aria-label', label );
	codeWrap.append( pre, textarea );
	wrap.append( gutter, codeWrap );

	let errorLines = new Set();

	const paint = () => {
		const value = textarea.value;
		code.innerHTML = highlight( value ) + '\n';
		const lines = value.split( '\n' ).length;
		let html = '';
		for ( let i = 1; i <= lines; i++ ) {
			html += `<span${ errorLines.has( i ) ? ' class="is-error"' : '' }>${ i }</span>`;
		}
		gutter.innerHTML = html;
		pre.scrollTop = textarea.scrollTop;
		pre.scrollLeft = textarea.scrollLeft;
		gutter.scrollTop = textarea.scrollTop;
	};

	textarea.addEventListener( 'input', () => {
		errorLines = new Set();
		paint();
	} );
	textarea.addEventListener( 'scroll', () => {
		pre.scrollTop = textarea.scrollTop;
		pre.scrollLeft = textarea.scrollLeft;
		gutter.scrollTop = textarea.scrollTop;
	} );
	textarea.addEventListener( 'keydown', ( event ) => {
		if ( ( event.metaKey || event.ctrlKey ) && event.key === 'Enter' ) {
			event.preventDefault();
			onRun();
			return;
		}
		if ( event.key === 'Tab' && ! event.shiftKey ) {
			event.preventDefault();
			const { selectionStart: s, selectionEnd: e, value } = textarea;
			textarea.value = value.slice( 0, s ) + '  ' + value.slice( e );
			textarea.selectionStart = textarea.selectionEnd = s + 2;
			paint();
		}
	} );

	return {
		el: wrap,
		textarea,
		get value() {
			return textarea.value;
		},
		set value( next ) {
			textarea.value = next ?? '';
			errorLines = new Set();
			paint();
		},
		markErrors( lines ) {
			errorLines = new Set( lines );
			paint();
		},
		paint,
	};
}
