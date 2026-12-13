/**
 * Diagrams admin page: render diagrams without a PNG in this browser,
 * upload each PNG and point the diagram blocks at it.
 */

import apiFetch from '@wordpress/api-fetch';
import { __, sprintf } from '@wordpress/i18n';
import { renderMermaid, resolveTheme } from '../blocks/diagram/render-mermaid.js';
import {
	svgToPngDataUrl,
	uploadDiagramPng,
} from '../blocks/diagram/png-upload.js';

const root = document.getElementById( 'forwp-ac-diagram-png' );

if ( root ) {
	const button = root.querySelector( '[data-forwp-diagram-png-run]' );
	const status = root.querySelector( '[data-forwp-diagram-png-status]' );
	const log = root.querySelector( '[data-forwp-diagram-png-log]' );
	const stage = root.querySelector( '[data-forwp-diagram-png-stage]' );
	const pluginTheme =
		( window.forwpAdvancedCodeDiagram || {} ).pluginTheme || 'light';
	let items = [];

	const say = ( text ) => {
		status.textContent = text;
	};
	const addLog = ( text, isError = false ) => {
		const li = document.createElement( 'li' );
		li.textContent = text;
		if ( isError ) {
			li.style.color = '#b32d2e';
		}
		log.appendChild( li );
	};

	async function load() {
		button.disabled = true;
		say( __( 'Checking…', '4wp-advanced-code' ) );
		try {
			const res = await apiFetch( {
				path: '/forwp-advanced-code/v1/diagrams/missing',
			} );
			items = res?.items || [];
		} catch ( e ) {
			say( e?.message || __( 'Could not load the list.', '4wp-advanced-code' ) );
			return;
		}
		if ( ! items.length ) {
			say( __( 'All diagrams have a PNG.', '4wp-advanced-code' ) );
			return;
		}
		say(
			sprintf(
				/* translators: %d: number of diagrams. */
				__( '%d diagram(s) without an up-to-date PNG.', '4wp-advanced-code' ),
				items.length
			)
		);
		button.disabled = false;
	}

	async function renderSvg( item ) {
		const result = await renderMermaid(
			item.code,
			resolveTheme( item.theme, pluginTheme ),
			true
		);
		// Measure in a real (off-screen) node so the PNG gets the true size.
		stage.innerHTML = result.svg;
		const el = stage.querySelector( 'svg' );
		const markup = el ? el.outerHTML : result.svg;
		stage.replaceChildren();
		return markup;
	}

	async function run() {
		button.disabled = true;
		log.replaceChildren();
		const done = new Set();
		let ok = 0;
		let failed = 0;

		for ( const [ i, item ] of items.entries() ) {
			say(
				sprintf(
					/* translators: 1: current, 2: total. */
					__( 'Rendering %1$d of %2$d…', '4wp-advanced-code' ),
					i + 1,
					items.length
				)
			);
			const label = `${ item.postTitle || '#' + item.postId } — ${
				item.title || item.code.split( '\n' )[ 0 ]
			}`;
			// Same source twice in one post: attach() already set both blocks.
			const key = `${ item.postId }:${ item.hash }`;
			if ( done.has( key ) ) {
				continue;
			}
			try {
				const svg = await renderSvg( item );
				const dataUrl = await svgToPngDataUrl( svg );
				const upload = await uploadDiagramPng( {
					dataUrl,
					// Server fills empty fields from the text around the diagram.
					title: '',
					alt: '',
					postId: item.postId,
					pngId: item.pngId,
					code: item.code,
				} );
				await apiFetch( {
					path: '/forwp-advanced-code/v1/diagram/attach',
					method: 'POST',
					data: {
						postId: item.postId,
						hash: item.hash,
						pngId: upload.id,
					},
				} );
				done.add( key );
				ok += 1;
				addLog( `✓ ${ label }` );
			} catch ( e ) {
				failed += 1;
				addLog( `✗ ${ label }: ${ e?.message || e }`, true );
			}
		}

		const summary = sprintf(
			/* translators: 1: done, 2: failed. */
			__( 'Done: %1$d saved, %2$d failed.', '4wp-advanced-code' ),
			ok,
			failed
		);
		addLog( summary, failed > 0 );
		say( summary );
		items = [];
		if ( failed ) {
			// Failed ones stay in the list for another try.
			await load();
		}
	}

	button.addEventListener( 'click', run );
	load();
}
