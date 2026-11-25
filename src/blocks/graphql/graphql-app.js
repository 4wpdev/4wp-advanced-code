/**
 * GraphQL Terminal — browser app.
 *
 * graphql-js parses, validates and executes queries against the training schema
 * with sample data. Nothing is sent to the server.
 */

import {
	buildSchema,
	executeSync,
	getNamedType,
	isEnumType,
	isInputObjectType,
	isInterfaceType,
	isObjectType,
	parse,
	print,
	validate,
} from 'graphql';
import { createStore, fieldResolver } from './mock-resolvers.js';
import { analyze, checkStep } from './check.js';
import { highlightGraphql, highlightJson } from './highlight.js';

const L = {
	run: 'Run',
	prettify: 'Prettify',
	reset: 'Reset',
	docs: 'Docs',
	query: 'Query',
	variables: 'Variables',
	response: 'Response',
	challenge: 'Challenge',
	playground: 'Playground',
	back: 'Back',
	next: 'Next',
	finish: 'Finish',
	solution: 'Show solution',
	restart: 'Restart',
	public: 'Public request',
	auth: 'Logged in (simulated)',
	runHint: 'Press Run or Ctrl/Cmd + Enter.',
	emptyResponse: 'Run a query to see the response.',
	correct: 'Correct!',
	wrong: 'Not yet.',
	done: 'Challenge complete',
	perfect: 'What you did well',
	optimize: 'What to optimize',
	nextSteps: 'Next steps',
	search: 'Search fields…',
	rootTypes: 'Root types',
	sandbox: 'Training schema · sample data · runs in your browser',
};

function el( tag, className, text ) {
	const node = document.createElement( tag );
	if ( className ) {
		node.className = className;
	}
	if ( text !== undefined ) {
		node.textContent = text;
	}
	return node;
}

function button( className, label, attrs = {} ) {
	const node = el( 'button', `forwp-ac-gql__btn ${ className || '' }`.trim(), label );
	node.type = 'button';
	Object.entries( attrs ).forEach( ( [ key, value ] ) => node.setAttribute( key, value ) );
	return node;
}

function storageGet( key ) {
	try {
		return JSON.parse( window.sessionStorage.getItem( key ) || 'null' );
	} catch ( e ) {
		return null;
	}
}

function storageSet( key, value ) {
	try {
		window.sessionStorage.setItem( key, JSON.stringify( value ) );
	} catch ( e ) {
		// Storage can be blocked; the app works without it.
	}
}

function errorJson( err ) {
	if ( err && typeof err.toJSON === 'function' ) {
		return err.toJSON();
	}
	return { message: String( err?.message || err ) };
}

function typeLabel( type ) {
	return String( type );
}

/**
 * Editor with line numbers and a highlighted overlay.
 *
 * @param {string}   lang     graphql | json.
 * @param {string}   label    aria-label.
 * @param {Function} onRun    Ctrl/Cmd + Enter handler.
 */
function createEditor( lang, label, onRun ) {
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
		code.innerHTML =
			( lang === 'json' ? highlightJson( value ) : highlightGraphql( value ) ) + '\n';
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

/**
 * Docs explorer over the schema.
 *
 * @param {Object} schema GraphQLSchema.
 */
function createDocs( schema ) {
	const root = el( 'aside', 'forwp-ac-gql__docs' );
	root.setAttribute( 'aria-label', L.docs );
	const head = el( 'div', 'forwp-ac-gql__docs-head' );
	const backBtn = button( 'forwp-ac-gql__btn--ghost forwp-ac-gql__docs-back', '‹' );
	backBtn.setAttribute( 'aria-label', L.back );
	const titleEl = el( 'strong', 'forwp-ac-gql__docs-title', L.docs );
	head.append( backBtn, titleEl );
	const search = el( 'input', 'forwp-ac-gql__docs-search' );
	search.type = 'search';
	search.placeholder = L.search;
	const body = el( 'div', 'forwp-ac-gql__docs-body' );
	root.append( head, search, body );

	const history = [];
	let current = null;

	const typeLink = ( type ) => {
		const frag = document.createDocumentFragment();
		const label = typeLabel( type );
		const named = getNamedType( type ).name;
		const [ before, after ] = label.split( named );
		frag.append( before || '' );
		const link = el( 'button', 'forwp-ac-gql__docs-type', named );
		link.type = 'button';
		link.addEventListener( 'click', () => go( named ) );
		frag.append( link, after || '' );
		return frag;
	};

	const render = () => {
		body.innerHTML = '';
		const filter = search.value.trim().toLowerCase();
		backBtn.hidden = history.length === 0;

		if ( ! current ) {
			titleEl.textContent = L.docs;
			body.append( el( 'p', 'forwp-ac-gql__docs-desc', 'A GraphQL schema describes every type and field you can ask for.' ) );
			body.append( el( 'div', 'forwp-ac-gql__docs-label', L.rootTypes ) );
			[ [ 'query', schema.getQueryType() ], [ 'mutation', schema.getMutationType() ] ].forEach( ( [ name, type ] ) => {
				if ( ! type ) {
					return;
				}
				const row = el( 'div', 'forwp-ac-gql__docs-field' );
				row.append( el( 'span', 'forwp-ac-gql-t-keyword', name ), ': ', typeLink( type ) );
				body.append( row );
			} );
			return;
		}

		const type = schema.getType( current );
		if ( ! type ) {
			return;
		}
		titleEl.textContent = type.name;
		if ( type.description ) {
			body.append( el( 'p', 'forwp-ac-gql__docs-desc', type.description ) );
		}

		if ( isObjectType( type ) && type.getInterfaces().length ) {
			const row = el( 'div', 'forwp-ac-gql__docs-meta' );
			row.append( 'implements ' );
			type.getInterfaces().forEach( ( iface, i ) => {
				if ( i ) {
					row.append( ', ' );
				}
				row.append( typeLink( iface ) );
			} );
			body.append( row );
		}

		if ( isEnumType( type ) ) {
			body.append( el( 'div', 'forwp-ac-gql__docs-label', 'Values' ) );
			type.getValues()
				.filter( ( v ) => ! filter || v.name.toLowerCase().includes( filter ) )
				.forEach( ( v ) => {
					const row = el( 'div', 'forwp-ac-gql__docs-field' );
					row.append( el( 'span', 'forwp-ac-gql-t-enum', v.name ) );
					if ( v.description ) {
						row.append( el( 'div', 'forwp-ac-gql__docs-fdesc', v.description ) );
					}
					body.append( row );
				} );
			return;
		}

		if ( isObjectType( type ) || isInterfaceType( type ) || isInputObjectType( type ) ) {
			body.append( el( 'div', 'forwp-ac-gql__docs-label', 'Fields' ) );
			Object.values( type.getFields() )
				.filter( ( f ) => ! filter || f.name.toLowerCase().includes( filter ) )
				.forEach( ( f ) => {
					const row = el( 'div', 'forwp-ac-gql__docs-field' );
					row.append( el( 'span', 'forwp-ac-gql-t-field', f.name ) );
					if ( f.args && f.args.length ) {
						row.append( '(' );
						f.args.forEach( ( arg, i ) => {
							if ( i ) {
								row.append( ', ' );
							}
							row.append( el( 'span', 'forwp-ac-gql-t-attr', arg.name ), ': ', typeLink( arg.type ) );
						} );
						row.append( ')' );
					}
					row.append( ': ', typeLink( f.type ) );
					if ( f.description ) {
						row.append( el( 'div', 'forwp-ac-gql__docs-fdesc', f.description ) );
					}
					body.append( row );
				} );
		}
	};

	const go = ( name ) => {
		if ( current !== name ) {
			history.push( current );
			current = name;
			search.value = '';
			render();
		}
	};

	backBtn.addEventListener( 'click', () => {
		current = history.length ? history.pop() : null;
		search.value = '';
		render();
	} );
	search.addEventListener( 'input', render );
	render();

	return { el: root, go };
}

/**
 * @param {HTMLElement} root    .forwp-ac-gql element.
 * @param {Object}      payload { slug, profile, sdl, data, showDocs }.
 */
export function initGraphqlTerminal( root, payload ) {
	const profile = payload.profile || {};
	const steps = Array.isArray( profile.steps ) ? profile.steps : [];
	const isChallenge = steps.length > 0;
	const storageKey = `forwp-ac-gql:${ payload.slug }`;

	let schema;
	try {
		schema = buildSchema( payload.sdl );
	} catch ( e ) {
		root.querySelector( '.forwp-ac-gql__ssr' )?.append( el( 'p', 'forwp-ac-gql__fatal', `Schema error: ${ e.message }` ) );
		return;
	}

	let store = createStore( payload.data );
	const saved = ( isChallenge && storageGet( storageKey ) ) || {};
	const state = {
		step: Math.min( Number( saved.step ) || 0, Math.max( 0, steps.length - 1 ) ),
		done: new Set( saved.done || [] ),
		drafts: saved.drafts || {},
		attempts: {},
		auth: Boolean( profile.auth ),
		finished: false,
	};

	const persist = () => {
		if ( isChallenge ) {
			storageSet( storageKey, { step: state.step, done: [ ...state.done ], drafts: state.drafts } );
		}
	};

	// ----- Layout -----
	const shell = root.querySelector( '.forwp-ac-gql__shell' );
	root.querySelector( '.forwp-ac-gql__ssr' )?.remove();
	const titlebar = shell.querySelector( '.forwp-ac-gql__titlebar' );

	const authBtn = button( 'forwp-ac-gql__auth', '' );
	titlebar.appendChild( authBtn );

	const toolbar = el( 'div', 'forwp-ac-gql__toolbar' );
	const runBtn = button( 'forwp-ac-gql__btn--run', `▶ ${ L.run }`, { title: 'Ctrl/Cmd + Enter' } );
	const prettyBtn = button( 'forwp-ac-gql__btn--ghost', L.prettify );
	const resetBtn = button( 'forwp-ac-gql__btn--ghost', L.reset );
	const docsBtn = button( 'forwp-ac-gql__btn--ghost', L.docs, { 'aria-pressed': 'false' } );
	toolbar.append( runBtn, prettyBtn, resetBtn, el( 'span', 'forwp-ac-gql__spacer' ), docsBtn );

	const layout = el( 'div', 'forwp-ac-gql__layout' );
	const docs = createDocs( schema );
	docs.el.hidden = ! payload.showDocs;
	docsBtn.setAttribute( 'aria-pressed', payload.showDocs ? 'true' : 'false' );

	const editorCol = el( 'div', 'forwp-ac-gql__col forwp-ac-gql__col--editor' );
	const queryEditor = createEditor( 'graphql', L.query, () => run() );
	const varsEditor = createEditor( 'json', L.variables, () => run() );
	editorCol.append(
		el( 'div', 'forwp-ac-gql__pane-label', L.query ),
		queryEditor.el,
		el( 'div', 'forwp-ac-gql__pane-label', L.variables ),
		varsEditor.el
	);

	const resultCol = el( 'div', 'forwp-ac-gql__col forwp-ac-gql__col--result' );
	const resultHead = el( 'div', 'forwp-ac-gql__pane-label' );
	const resultMeta = el( 'span', 'forwp-ac-gql__meta' );
	resultHead.append( L.response, resultMeta );
	const resultPre = el( 'pre', 'forwp-ac-gql__result' );
	resultPre.setAttribute( 'aria-live', 'polite' );
	resultPre.innerHTML = `<span class="forwp-ac-gql__placeholder">${ L.emptyResponse }</span>`;
	resultCol.append( resultHead, resultPre );

	layout.append( docs.el, editorCol, resultCol );

	// Tour panel (challenge) or intro (playground).
	const tour = el( 'aside', 'forwp-ac-gql__tour' );
	tour.setAttribute( 'aria-live', 'polite' );
	const kicker = el( 'div', 'forwp-ac-gql__kicker', isChallenge ? L.challenge : L.playground );
	const progress = el( 'div', 'forwp-ac-gql__progress' );
	const stepTitle = el( 'h3', 'forwp-ac-gql__step-title' );
	const stepBody = el( 'div', 'forwp-ac-gql__step-body' );
	const feedback = el( 'div', 'forwp-ac-gql__feedback' );
	feedback.hidden = true;
	const actions = el( 'div', 'forwp-ac-gql__actions' );
	const backBtn = button( 'forwp-ac-gql__btn--ghost', L.back );
	const solutionBtn = button( '', L.solution );
	const nextBtn = button( 'forwp-ac-gql__btn--primary', L.next );
	actions.append( backBtn, solutionBtn, nextBtn );
	tour.append( kicker, progress, stepTitle, stepBody, feedback, actions );
	layout.append( tour );

	const statusbar = el( 'div', 'forwp-ac-gql__statusbar' );
	const statusLeft = el( 'span', '', `GraphQL · ${ L.sandbox }` );
	const statusRight = el( 'span' );
	statusbar.append( statusLeft, statusRight );

	shell.append( toolbar, layout, statusbar );

	// ----- Helpers -----
	const currentStep = () => ( isChallenge ? steps[ state.step ] : null );

	const starterFor = ( step ) =>
		step?.starter ?? profile.starter ?? 'query {\n  \n}';

	const varsFor = ( step ) => {
		const v = step?.variables ?? profile.variables;
		return v && Object.keys( v ).length ? JSON.stringify( v, null, 2 ) : '';
	};

	const paintAuth = () => {
		authBtn.textContent = state.auth ? `● ${ L.auth }` : `○ ${ L.public }`;
		authBtn.classList.toggle( 'is-auth', state.auth );
		authBtn.title = 'Toggle simulated authentication (mutations and private fields need it).';
	};

	const showFeedback = ( kind, title, lines = [] ) => {
		feedback.hidden = false;
		feedback.className = `forwp-ac-gql__feedback forwp-ac-gql__feedback--${ kind }`;
		feedback.innerHTML = '';
		feedback.append( el( 'strong', '', title ) );
		if ( lines.length ) {
			const ul = el( 'ul' );
			lines.forEach( ( line ) => ul.append( el( 'li', '', line ) ) );
			feedback.append( ul );
		}
	};

	const showResult = ( result, ms ) => {
		resultPre.innerHTML = highlightJson( JSON.stringify( result, null, 2 ) );
		const hasErrors = Boolean( result.errors?.length );
		resultMeta.textContent = ` · POST ${ profile.endpoint || '/graphql' } · 200 OK${ hasErrors ? ' · errors' : '' } · ${ ms } ms`;
		resultPre.classList.toggle( 'has-errors', hasErrors && ! result.data );
		const lines = ( result.errors || [] )
			.flatMap( ( err ) => err.locations || [] )
			.map( ( loc ) => loc.line );
		queryEditor.markErrors( lines );
	};

	const renderStep = () => {
		feedback.hidden = true;
		const step = currentStep();

		if ( ! isChallenge ) {
			progress.textContent = '';
			stepTitle.textContent = profile.title || 'GraphQL';
			stepBody.innerHTML = '';
			if ( profile.description ) {
				stepBody.append( el( 'p', '', profile.description ) );
			}
			stepBody.append( el( 'p', 'forwp-ac-gql__muted', L.runHint ) );
			actions.hidden = true;
			statusRight.textContent = '';
			return;
		}

		if ( state.finished ) {
			renderCompletion();
			return;
		}

		progress.textContent = `Step ${ state.step + 1 } of ${ steps.length }`;
		statusRight.textContent = progress.textContent;
		stepTitle.textContent = step.title || `Step ${ state.step + 1 }`;
		stepBody.innerHTML = '';
		if ( step.hint ) {
			stepBody.append( el( 'p', '', step.hint ) );
		}
		if ( step.body ) {
			stepBody.append( el( 'p', 'forwp-ac-gql__muted', step.body ) );
		}
		if ( step.auth !== undefined ) {
			state.auth = Boolean( step.auth );
			paintAuth();
		}

		const hasCheck = Boolean( step.check );
		const isDone = state.done.has( state.step ) || ! hasCheck;
		backBtn.disabled = state.step === 0;
		nextBtn.disabled = ! isDone;
		nextBtn.textContent = state.step === steps.length - 1 ? L.finish : L.next;
		const attempts = state.attempts[ state.step ] || 0;
		solutionBtn.hidden = ! step.solution || attempts < ( step.reveal_after_attempts ?? 2 ) || state.done.has( state.step );
		actions.hidden = false;

		if ( state.done.has( state.step ) && step.feedback_correct ) {
			showFeedback( 'ok', L.correct, [ step.feedback_correct ] );
		}

		queryEditor.value = state.drafts[ state.step ] ?? starterFor( step );
		varsEditor.value = varsFor( step );
	};

	const renderCompletion = () => {
		const completion = profile.completion || {};
		progress.textContent = '';
		statusRight.textContent = L.done;
		stepTitle.textContent = L.done;
		stepBody.innerHTML = '';
		[ [ 'perfect', L.perfect ], [ 'optimize', L.optimize ], [ 'next', L.nextSteps ] ].forEach( ( [ key, label ] ) => {
			const items = Array.isArray( completion[ key ] ) ? completion[ key ] : [];
			if ( ! items.length ) {
				return;
			}
			stepBody.append( el( 'div', 'forwp-ac-gql__docs-label', label ) );
			const ul = el( 'ul' );
			items.forEach( ( item ) => {
				const li = el( 'li' );
				if ( item && typeof item === 'object' && item.url ) {
					const a = el( 'a', '', item.label || item.url );
					a.href = item.url;
					li.append( a );
				} else {
					li.textContent = String( item );
				}
				ul.append( li );
			} );
			stepBody.append( ul );
		} );
		backBtn.disabled = false;
		solutionBtn.hidden = true;
		nextBtn.disabled = false;
		nextBtn.textContent = L.restart;
	};

	// ----- Run -----
	function run() {
		const source = queryEditor.value;
		const started = performance.now();
		const step = currentStep();
		let variables = {};
		let result;
		let phase = 'executed';
		let analysis = null;

		if ( varsEditor.value.trim() ) {
			try {
				variables = JSON.parse( varsEditor.value );
			} catch ( e ) {
				result = { errors: [ { message: `Variables are invalid JSON: ${ e.message }` } ] };
				phase = 'syntax';
			}
		}

		if ( ! result ) {
			let document;
			try {
				document = parse( source );
			} catch ( e ) {
				result = { errors: [ errorJson( e ) ] };
				phase = 'syntax';
			}
			if ( document ) {
				analysis = analyze( document, variables );
				const errors = validate( schema, document );
				if ( errors.length ) {
					result = { errors: errors.map( errorJson ) };
					phase = 'validation';
				} else {
					const out = executeSync( {
						schema,
						document,
						variableValues: variables,
						contextValue: { store, auth: state.auth },
						fieldResolver,
					} );
					result = {};
					if ( out.errors?.length ) {
						result.errors = out.errors.map( errorJson );
					}
					if ( 'data' in out ) {
						result.data = out.data;
					}
				}
			}
		}

		showResult( result, Math.max( 1, Math.round( performance.now() - started ) ) );

		if ( ! step || ! step.check || state.finished ) {
			return;
		}

		state.drafts[ state.step ] = source;
		const verdict = checkStep( step, { source, analysis, result, phase } );
		if ( verdict.ok ) {
			state.done.add( state.step );
			nextBtn.disabled = false;
			solutionBtn.hidden = true;
			showFeedback( 'ok', L.correct, step.feedback_correct ? [ step.feedback_correct ] : [] );
		} else {
			state.attempts[ state.step ] = ( state.attempts[ state.step ] || 0 ) + 1;
			const lines = [ ...( step.feedback_wrong ? [ step.feedback_wrong ] : [] ), ...verdict.issues ];
			showFeedback( 'warn', L.wrong, lines );
			if ( step.solution && state.attempts[ state.step ] >= ( step.reveal_after_attempts ?? 2 ) ) {
				solutionBtn.hidden = false;
			}
		}
		persist();
	}

	// ----- Events -----
	runBtn.addEventListener( 'click', run );

	prettyBtn.addEventListener( 'click', () => {
		try {
			queryEditor.value = print( parse( queryEditor.value ) );
		} catch ( e ) {
			showResult( { errors: [ errorJson( e ) ] }, 0 );
		}
	} );

	resetBtn.addEventListener( 'click', () => {
		store = createStore( payload.data );
		const step = currentStep();
		queryEditor.value = starterFor( step );
		varsEditor.value = varsFor( step );
		if ( isChallenge ) {
			delete state.drafts[ state.step ];
			persist();
		}
		resultMeta.textContent = '';
		resultPre.innerHTML = `<span class="forwp-ac-gql__placeholder">${ L.emptyResponse }</span>`;
	} );

	docsBtn.addEventListener( 'click', () => {
		docs.el.hidden = ! docs.el.hidden;
		docsBtn.setAttribute( 'aria-pressed', docs.el.hidden ? 'false' : 'true' );
		root.classList.toggle( 'forwp-ac-gql--docs-open', ! docs.el.hidden );
	} );
	root.classList.toggle( 'forwp-ac-gql--docs-open', ! docs.el.hidden );

	authBtn.addEventListener( 'click', () => {
		state.auth = ! state.auth;
		paintAuth();
	} );

	queryEditor.textarea.addEventListener( 'input', () => {
		if ( isChallenge && ! state.finished ) {
			state.drafts[ state.step ] = queryEditor.value;
			persist();
		}
	} );

	backBtn.addEventListener( 'click', () => {
		if ( state.finished ) {
			state.finished = false;
		} else if ( state.step > 0 ) {
			state.step -= 1;
		}
		persist();
		renderStep();
	} );

	nextBtn.addEventListener( 'click', () => {
		if ( state.finished ) {
			state.finished = false;
			state.step = 0;
			state.done = new Set();
			state.drafts = {};
			state.attempts = {};
			store = createStore( payload.data );
			persist();
			renderStep();
			return;
		}
		if ( state.step >= steps.length - 1 ) {
			state.finished = true;
		} else {
			state.step += 1;
		}
		persist();
		renderStep();
	} );

	solutionBtn.addEventListener( 'click', () => {
		const step = currentStep();
		if ( step?.solution ) {
			queryEditor.value = step.solution;
			if ( step.solution_variables ) {
				varsEditor.value = JSON.stringify( step.solution_variables, null, 2 );
			}
			queryEditor.textarea.focus();
		}
	} );

	paintAuth();
	if ( ! isChallenge ) {
		queryEditor.value = starterFor( null );
		varsEditor.value = varsFor( null );
	}
	renderStep();
	root.classList.add( 'is-ready' );
}
