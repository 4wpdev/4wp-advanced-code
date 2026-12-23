/**
 * SQL Terminal — frontend boot.
 */

import { initSqlTerminal } from './sql-app.js';

function boot() {
	document.querySelectorAll( '[data-forwp-sql]:not(.is-ready)' ).forEach( ( root ) => {
		const script = root.querySelector( '.forwp-ac-sql__payload' );
		if ( ! script ) {
			return;
		}
		try {
			initSqlTerminal( root, JSON.parse( script.textContent || '{}' ) );
		} catch ( e ) {
			// eslint-disable-next-line no-console
			console.error( '[4WP SQL]', e );
		}
	} );
}

if ( document.readyState === 'loading' ) {
	document.addEventListener( 'DOMContentLoaded', boot );
} else {
	boot();
}
