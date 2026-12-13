/**
 * Persist rendered SVG as PNG in the Media Library.
 */

import apiFetch from '@wordpress/api-fetch';

/**
 * @param {string} svgMarkup
 * @return {Promise<string>} data:image/png;base64,…
 */
export async function svgToPngDataUrl( svgMarkup, scale = 2 ) {
	const { markup: svg, width: baseWidth, height: baseHeight } =
		withIntrinsicSize( svgMarkup.trim() );
	if ( ! svg ) {
		throw new Error( 'Empty SVG' );
	}

	const blob = new Blob( [ svg ], { type: 'image/svg+xml;charset=utf-8' } );
	const url = URL.createObjectURL( blob );

	try {
		const img = await loadImage( url );
		const width = Math.max(
			1,
			Math.round( ( baseWidth || img.naturalWidth || 800 ) * scale )
		);
		const height = Math.max(
			1,
			Math.round( ( baseHeight || img.naturalHeight || 600 ) * scale )
		);
		const canvas = document.createElement( 'canvas' );
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext( '2d' );
		if ( ! ctx ) {
			throw new Error( 'Canvas unavailable' );
		}
		ctx.fillStyle = '#ffffff';
		ctx.fillRect( 0, 0, width, height );
		ctx.drawImage( img, 0, 0, width, height );
		return canvas.toDataURL( 'image/png' );
	} finally {
		URL.revokeObjectURL( url );
	}
}

/**
 * Mermaid writes width="100%": as an image that falls back to 300×150.
 * Use the viewBox size instead.
 *
 * @param {string} svg SVG markup.
 * @return {{ markup: string, width: number, height: number }}
 */
function withIntrinsicSize( svg ) {
	if ( ! svg ) {
		return { markup: '', width: 0, height: 0 };
	}
	const doc = new window.DOMParser().parseFromString(
		svg,
		'image/svg+xml'
	);
	const el = doc.documentElement;
	if ( ! el || el.nodeName.toLowerCase() !== 'svg' ) {
		return { markup: svg, width: 0, height: 0 };
	}
	const box = ( el.getAttribute( 'viewBox' ) || '' )
		.trim()
		.split( /[\s,]+/ )
		.map( Number );
	if ( box.length !== 4 || ! ( box[ 2 ] > 0 ) || ! ( box[ 3 ] > 0 ) ) {
		return { markup: svg, width: 0, height: 0 };
	}
	const [ , , width, height ] = box;
	el.setAttribute( 'width', String( width ) );
	el.setAttribute( 'height', String( height ) );
	el.style.removeProperty( 'max-width' );
	return {
		markup: new window.XMLSerializer().serializeToString( el ),
		width,
		height,
	};
}

/**
 * @param {string} src
 * @return {Promise<HTMLImageElement>}
 */
function loadImage( src ) {
	return new Promise( ( resolve, reject ) => {
		const img = new Image();
		img.onload = () => resolve( img );
		img.onerror = () => reject( new Error( 'SVG image load failed' ) );
		img.src = src;
	} );
}

/**
 * @param {Object} opts
 * @param {string} opts.dataUrl
 * @param {string} [opts.title]
 * @param {string} [opts.alt]
 * @param {number} [opts.postId]
 * @param {number} [opts.pngId]
 * @param {string} [opts.code]  Mermaid source the PNG was rendered from.
 */
export async function uploadDiagramPng( opts ) {
	return apiFetch( {
		path: '/forwp-advanced-code/v1/diagram/png',
		method: 'POST',
		data: {
			dataUrl: opts.dataUrl,
			title: opts.title || '',
			alt: opts.alt || '',
			postId: opts.postId || 0,
			pngId: opts.pngId || 0,
			code: opts.code || '',
		},
	} );
}
