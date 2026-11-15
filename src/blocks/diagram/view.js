/**
 * Progressive enhancement: step highlight + edge animation.
 * Maps by source node IDs (%% steps: A,B,C), not Mermaid-generated IDs.
 * Respects prefers-reduced-motion.
 */

import { renderMermaid } from './render-mermaid';

function prefersReducedMotion() {
	return (
		window.matchMedia &&
		window.matchMedia( '(prefers-reduced-motion: reduce)' ).matches
	);
}

/**
 * Find SVG group/node whose id encodes the source node id.
 *
 * @param {SVGElement} svg
 * @param {string} nodeId
 * @return {Element|null}
 */
function findNode( svg, nodeId ) {
	const safe = nodeId.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' );
	const re = new RegExp( `(^|[-_])${ safe }($|[-_])`, 'i' );

	const candidates = svg.querySelectorAll(
		'.node, .flowchart-label, [id], g[class*="node"]'
	);
	for ( const el of candidates ) {
		const id = el.getAttribute( 'id' ) || '';
		const dataId = el.getAttribute( 'data-id' ) || '';
		if ( dataId === nodeId || id === nodeId || re.test( id ) ) {
			return el.closest( 'g' ) || el;
		}
	}

	// Fallback: title text matches label-less id usage.
	for ( const el of svg.querySelectorAll( 'g.node, g[id]' ) ) {
		const id = el.getAttribute( 'id' ) || '';
		if ( id.includes( `-${ nodeId }-` ) || id.endsWith( `-${ nodeId }` ) ) {
			return el;
		}
	}

	return null;
}

/**
 * @param {SVGElement} svg
 * @param {string} fromId
 * @param {string} toId
 * @return {Element|null}
 */
function findEdge( svg, fromId, toId ) {
	const paths = svg.querySelectorAll(
		'.edgePath, .flowchart-link, path[id*="L_"], path[class*="edge"]'
	);
	const a = fromId.toLowerCase();
	const b = toId.toLowerCase();

	for ( const path of paths ) {
		const id = ( path.getAttribute( 'id' ) || '' ).toLowerCase();
		const parentId = (
			path.closest( '[id]' )?.getAttribute( 'id' ) || ''
		).toLowerCase();
		const hay = id + ' ' + parentId;
		if ( hay.includes( a ) && hay.includes( b ) ) {
			return path.tagName === 'path' ? path : path.querySelector( 'path' ) || path;
		}
	}

	return null;
}

function clearHighlights( root ) {
	root.querySelectorAll( '.forwp-diagram-is-active, .forwp-diagram-is-edge' ).forEach(
		( el ) => {
			el.classList.remove( 'forwp-diagram-is-active', 'forwp-diagram-is-edge' );
			el.style.removeProperty( 'stroke-dasharray' );
			el.style.removeProperty( 'stroke-dashoffset' );
		}
	);
}

function animateEdge( edge ) {
	if ( ! edge || prefersReducedMotion() ) {
		edge?.classList.add( 'forwp-diagram-is-edge' );
		return;
	}

	edge.classList.add( 'forwp-diagram-is-edge' );
	const length =
		typeof edge.getTotalLength === 'function' ? edge.getTotalLength() : 200;
	edge.style.strokeDasharray = String( length );
	edge.style.strokeDashoffset = String( length );
	// Force reflow then animate.
	void edge.getBoundingClientRect();
	edge.style.transition = 'stroke-dashoffset 0.6s ease';
	edge.style.strokeDashoffset = '0';
}

/**
 * @param {HTMLElement} figure
 */
function bootDiagram( figure ) {
	if ( figure.dataset.forwpDiagramReady === '1' ) {
		return;
	}

	const stepsRaw = figure.getAttribute( 'data-forwp-steps' ) || '';
	const steps = stepsRaw
		.split( ',' )
		.map( ( s ) => s.trim() )
		.filter( Boolean );
	if ( ! steps.length ) {
		return;
	}

	const svg = figure.querySelector( 'svg' );
	const controls = figure.querySelector( '.forwp-diagram__controls' );
	if ( ! svg || ! controls ) {
		return;
	}

	controls.hidden = false;
	figure.dataset.forwpDiagramReady = '1';

	let index = -1;
	let playTimer = null;

	const showStep = ( i ) => {
		clearHighlights( figure );
		if ( i < 0 || i >= steps.length ) {
			return;
		}
		const node = findNode( svg, steps[ i ] );
		node?.classList.add( 'forwp-diagram-is-active' );
		if ( i > 0 ) {
			const edge = findEdge( svg, steps[ i - 1 ], steps[ i ] );
			animateEdge( edge );
		}
	};

	const go = ( delta ) => {
		index = Math.max( 0, Math.min( steps.length - 1, index + delta ) );
		showStep( index );
	};

	const stopPlay = () => {
		if ( playTimer ) {
			window.clearInterval( playTimer );
			playTimer = null;
		}
		const btn = controls.querySelector( '[data-forwp-diagram-action="play"]' );
		if ( btn ) {
			btn.textContent = btn.dataset.labelPlay || 'Play';
		}
	};

	controls.addEventListener( 'click', ( event ) => {
		const btn = event.target.closest( '[data-forwp-diagram-action]' );
		if ( ! btn ) {
			return;
		}
		const action = btn.getAttribute( 'data-forwp-diagram-action' );
		if ( action === 'prev' ) {
			stopPlay();
			if ( index < 0 ) {
				index = 0;
			}
			go( -1 );
		} else if ( action === 'next' ) {
			stopPlay();
			if ( index < 0 ) {
				index = -1;
			}
			go( 1 );
		} else if ( action === 'play' ) {
			if ( playTimer ) {
				stopPlay();
				return;
			}
			btn.dataset.labelPlay = btn.textContent;
			btn.textContent = 'Pause';
			if ( index < 0 ) {
				index = -1;
			}
			const tick = () => {
				if ( index >= steps.length - 1 ) {
					stopPlay();
					return;
				}
				go( 1 );
			};
			tick();
			if ( ! prefersReducedMotion() ) {
				playTimer = window.setInterval( tick, 1200 );
			}
		}
	} );

	svg.addEventListener( 'click', ( event ) => {
		const g = event.target.closest( 'g[id], .node' );
		if ( ! g ) {
			return;
		}
		const id = g.getAttribute( 'id' ) || '';
		const hit = steps.findIndex( ( step ) => {
			const re = new RegExp(
				`(^|[-_])${ step.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' ) }($|[-_])`,
				'i'
			);
			return re.test( id ) || id.includes( `-${ step }-` );
		} );
		if ( hit >= 0 ) {
			stopPlay();
			index = hit;
			showStep( index );
		}
	} );
}


/* ---------- Zoom: fullscreen viewer (scale + pan), any diagram ---------- */

const ICONS = {
	open: '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" x2="14" y1="3" y2="10"/><line x1="3" x2="10" y1="21" y2="14"/>',
	in: '<circle cx="11" cy="11" r="8"/><line x1="21" x2="16.65" y1="21" y2="16.65"/><line x1="11" x2="11" y1="8" y2="14"/><line x1="8" x2="14" y1="11" y2="11"/>',
	out: '<circle cx="11" cy="11" r="8"/><line x1="21" x2="16.65" y1="21" y2="16.65"/><line x1="8" x2="14" y1="11" y2="11"/>',
	fit: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/>',
	close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
};

function icon( name ) {
	return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ ICONS[ name ] }</svg>`;
}

function button( action, label ) {
	return `<button type="button" class="forwp-diagram-zoom__btn" data-zoom="${ action }" aria-label="${ label }" title="${ label }">${ icon( action ) }</button>`;
}

/**
 * Visible diagram source: inline SVG, else the PNG.
 *
 * @param {HTMLElement} figure
 * @return {{node: Element, width: number, height: number}|null}
 */
function zoomSource( figure ) {
	const svg = figure.querySelector( '.forwp-diagram__canvas svg' );
	const img = figure.querySelector( '.forwp-diagram__canvas img' );
	const useSvg = svg && svg.getBoundingClientRect().width > 0;
	if ( useSvg ) {
		const vb = svg.viewBox?.baseVal;
		const rect = svg.getBoundingClientRect();
		return {
			node: svg,
			width: vb && vb.width ? vb.width : rect.width,
			height: vb && vb.height ? vb.height : rect.height,
		};
	}
	if ( img ) {
		return {
			node: img,
			width: img.naturalWidth || img.width,
			height: img.naturalHeight || img.height,
		};
	}
	return null;
}

function openZoom( figure, opener ) {
	const source = zoomSource( figure );
	if ( ! source || ! source.width || ! source.height ) {
		return;
	}

	const dark = figure.classList.contains( 'forwp-diagram--theme-dark' );
	const overlay = document.createElement( 'div' );
	overlay.className = 'forwp-diagram-zoom' + ( dark ? ' is-dark' : '' );
	overlay.setAttribute( 'role', 'dialog' );
	overlay.setAttribute( 'aria-modal', 'true' );
	overlay.setAttribute( 'aria-label', 'Diagram' );
	overlay.innerHTML =
		'<div class="forwp-diagram-zoom__bar">' +
		button( 'out', 'Zoom out' ) +
		'<span class="forwp-diagram-zoom__pct" aria-live="polite"></span>' +
		button( 'in', 'Zoom in' ) +
		button( 'fit', 'Fit to screen' ) +
		button( 'close', 'Close' ) +
		'</div><div class="forwp-diagram-zoom__stage"><div class="forwp-diagram-zoom__content forwp-diagram"></div></div>';

	const stage = overlay.querySelector( '.forwp-diagram-zoom__stage' );
	const content = overlay.querySelector( '.forwp-diagram-zoom__content' );
	const pct = overlay.querySelector( '.forwp-diagram-zoom__pct' );

	const clone = source.node.cloneNode( true );
	clone.removeAttribute( 'style' );
	clone.setAttribute( 'width', String( source.width ) );
	clone.setAttribute( 'height', String( source.height ) );
	clone.style.width = source.width + 'px';
	clone.style.height = source.height + 'px';
	clone.style.maxWidth = 'none';
	content.style.width = source.width + 'px';
	content.style.height = source.height + 'px';
	content.appendChild( clone );

	document.body.appendChild( overlay );
	const prevOverflow = document.documentElement.style.overflow;
	document.documentElement.style.overflow = 'hidden';

	let scale = 1;
	let x = 0;
	let y = 0;
	const MIN = 0.1;
	const MAX = 8;

	const apply = () => {
		content.style.transform = `translate(${ x }px, ${ y }px) scale(${ scale })`;
		pct.textContent = Math.round( scale * 100 ) + '%';
	};

	const fit = () => {
		const r = stage.getBoundingClientRect();
		scale = Math.min( MAX, Math.max( MIN, Math.min( r.width / source.width, r.height / source.height ) * 0.92 ) );
		x = ( r.width - source.width * scale ) / 2;
		y = ( r.height - source.height * scale ) / 2;
		apply();
	};

	// Zoom keeping the point (cx, cy) of the stage in place.
	const zoomAt = ( factor, cx, cy ) => {
		const next = Math.min( MAX, Math.max( MIN, scale * factor ) );
		const k = next / scale;
		x = cx - ( cx - x ) * k;
		y = cy - ( cy - y ) * k;
		scale = next;
		apply();
	};

	const zoomCenter = ( factor ) => {
		const r = stage.getBoundingClientRect();
		zoomAt( factor, r.width / 2, r.height / 2 );
	};

	stage.addEventListener(
		'wheel',
		( event ) => {
			event.preventDefault();
			const r = stage.getBoundingClientRect();
			zoomAt( Math.exp( -event.deltaY * 0.0015 ), event.clientX - r.left, event.clientY - r.top );
		},
		{ passive: false }
	);

	// Pan with one pointer, pinch with two.
	const pointers = new Map();
	let pinch = 0;
	stage.addEventListener( 'pointerdown', ( event ) => {
		stage.setPointerCapture( event.pointerId );
		pointers.set( event.pointerId, { x: event.clientX, y: event.clientY } );
		stage.classList.add( 'is-dragging' );
	} );
	stage.addEventListener( 'pointermove', ( event ) => {
		const prev = pointers.get( event.pointerId );
		if ( ! prev ) {
			return;
		}
		const cur = { x: event.clientX, y: event.clientY };
		pointers.set( event.pointerId, cur );
		if ( pointers.size === 2 ) {
			const [ a, b ] = [ ...pointers.values() ];
			const dist = Math.hypot( a.x - b.x, a.y - b.y );
			if ( pinch ) {
				const r = stage.getBoundingClientRect();
				zoomAt( dist / pinch, ( a.x + b.x ) / 2 - r.left, ( a.y + b.y ) / 2 - r.top );
			}
			pinch = dist;
			return;
		}
		x += cur.x - prev.x;
		y += cur.y - prev.y;
		apply();
	} );
	const release = ( event ) => {
		pointers.delete( event.pointerId );
		pinch = 0;
		if ( ! pointers.size ) {
			stage.classList.remove( 'is-dragging' );
		}
	};
	stage.addEventListener( 'pointerup', release );
	stage.addEventListener( 'pointercancel', release );
	stage.addEventListener( 'dblclick', ( event ) => {
		const r = stage.getBoundingClientRect();
		zoomAt( 2, event.clientX - r.left, event.clientY - r.top );
	} );

	const close = () => {
		document.removeEventListener( 'keydown', onKey );
		window.removeEventListener( 'resize', fit );
		overlay.remove();
		document.documentElement.style.overflow = prevOverflow;
		opener?.focus();
	};

	const onKey = ( event ) => {
		if ( event.key === 'Escape' ) {
			close();
		} else if ( event.key === '+' || event.key === '=' ) {
			zoomCenter( 1.25 );
		} else if ( event.key === '-' ) {
			zoomCenter( 0.8 );
		} else if ( event.key === '0' ) {
			fit();
		}
	};

	overlay.querySelector( '.forwp-diagram-zoom__bar' ).addEventListener( 'click', ( event ) => {
		const action = event.target.closest( '[data-zoom]' )?.getAttribute( 'data-zoom' );
		if ( action === 'in' ) {
			zoomCenter( 1.25 );
		} else if ( action === 'out' ) {
			zoomCenter( 0.8 );
		} else if ( action === 'fit' ) {
			fit();
		} else if ( action === 'close' ) {
			close();
		}
	} );

	document.addEventListener( 'keydown', onKey );
	window.addEventListener( 'resize', fit );
	fit();
	overlay.querySelector( '[data-zoom="close"]' ).focus();
}

function bootZoom( figure ) {
	if ( figure.dataset.forwpZoomReady === '1' || ! zoomSource( figure ) ) {
		return;
	}
	figure.dataset.forwpZoomReady = '1';
	const opener = document.createElement( 'button' );
	opener.type = 'button';
	opener.className = 'forwp-diagram__zoom';
	opener.setAttribute( 'aria-label', 'Zoom diagram' );
	opener.title = 'Zoom diagram';
	opener.innerHTML = icon( 'open' );
	opener.addEventListener( 'click', () => openZoom( figure, opener ) );
	figure.appendChild( opener );
}

/* ---------- Front-end Mermaid for diagrams saved without SVG (e.g. CLI import) ---------- */

let mermaidLoading = null;

function loadMermaid( src ) {
	if ( window.mermaid && typeof window.mermaid.render === 'function' ) {
		return Promise.resolve();
	}
	if ( ! mermaidLoading ) {
		mermaidLoading = new Promise( ( resolve, reject ) => {
			const script = document.createElement( 'script' );
			script.src = src;
			script.async = true;
			script.onload = () => resolve();
			script.onerror = () => {
				mermaidLoading = null;
				reject( new Error( 'Mermaid failed to load' ) );
			};
			document.head.appendChild( script );
		} );
	}
	return mermaidLoading;
}

/**
 * Pin the SVG to its viewBox size (same as the PHP render of saved SVG).
 *
 * @param {SVGElement} svg
 */
function pinSvgSize( svg ) {
	const vb = svg.viewBox?.baseVal;
	svg.removeAttribute( 'style' );
	if ( vb && vb.width && vb.height ) {
		svg.setAttribute( 'width', String( vb.width ) );
		svg.setAttribute( 'height', String( vb.height ) );
	}
}

async function renderFallback( figure ) {
	if ( figure.dataset.forwpRendered ) {
		return;
	}
	figure.dataset.forwpRendered = '1';
	const canvas = figure.querySelector( '.forwp-diagram__canvas' );
	const code = figure.querySelector( '.forwp-diagram__fallback code' );
	if ( ! canvas || ! code ) {
		return;
	}
	try {
		await loadMermaid( figure.getAttribute( 'data-forwp-mermaid-src' ) );
		const theme = figure.classList.contains( 'forwp-diagram--theme-dark' ) ? 'dark' : 'light';
		const { svg } = await renderMermaid( code.textContent || '', theme );
		const wrap = document.createElement( 'div' );
		wrap.className = 'forwp-diagram__svg';
		wrap.innerHTML = svg;
		const el = wrap.querySelector( 'svg' );
		if ( ! el ) {
			return;
		}
		pinSvgSize( el );
		el.setAttribute( 'role', 'img' );
		canvas.replaceChildren( wrap );
		figure.classList.add( 'forwp-diagram--has-svg' );
		bootZoom( figure );
		if ( figure.classList.contains( 'forwp-diagram--has-steps' ) ) {
			bootDiagram( figure );
		}
	} catch ( error ) {
		// Keep the code fallback visible.
		figure.dataset.forwpRendered = 'error';
	}
}

function bootFallbacks() {
	const figures = document.querySelectorAll( 'figure.forwp-diagram[data-forwp-mermaid-src]' );
	if ( ! figures.length ) {
		return;
	}
	if ( ! ( 'IntersectionObserver' in window ) ) {
		figures.forEach( renderFallback );
		return;
	}
	const observer = new IntersectionObserver(
		( entries ) => {
			entries.forEach( ( entry ) => {
				if ( entry.isIntersecting ) {
					observer.unobserve( entry.target );
					renderFallback( entry.target );
				}
			} );
		},
		{ rootMargin: '400px 0px' }
	);
	figures.forEach( ( figure ) => observer.observe( figure ) );
}

function bootAll() {
	bootFallbacks();
	document.querySelectorAll( 'figure.forwp-diagram' ).forEach( bootZoom );
	document
		.querySelectorAll( '.wp-block-forwp-diagram.forwp-diagram--has-steps' )
		.forEach( bootDiagram );
}

if ( document.readyState === 'loading' ) {
	document.addEventListener( 'DOMContentLoaded', bootAll, { once: true } );
} else {
	bootAll();
}
