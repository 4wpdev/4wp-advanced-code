/**
 * GraphQL Terminal — frontend boot.
 */

import { initGraphqlTerminal } from './graphql-app.js';

function boot() {
	document.querySelectorAll( '[data-forwp-gql]:not(.is-ready)' ).forEach( ( root ) => {
		const script = root.querySelector( '.forwp-ac-gql__payload' );
		if ( ! script ) {
			return;
		}
		try {
			initGraphqlTerminal( root, JSON.parse( script.textContent || '{}' ) );
		} catch ( e ) {
			// eslint-disable-next-line no-console
			console.error( '[4WP GraphQL]', e );
		}
	} );
}

if ( document.readyState === 'loading' ) {
	document.addEventListener( 'DOMContentLoaded', boot );
} else {
	boot();
}
