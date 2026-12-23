/**
 * SQL Terminal — browser app.
 *
 * Statements run in a training database inside the page (engine.js). Nothing is sent to the server.
 */

import { Database } from './engine.js';
import { checkStep } from './check.js';
import { highlightSql } from './highlight.js';
import { typeName } from './table.js';
import { button, createEditor, el, storageGet, storageSet } from '../../shared/practice-ui.js';

const L = {
	run: 'Run',
	explain: 'Explain',
	reset: 'Reset',
	resetTitle: 'Put back the starting query and the original data',
	tables: 'Tables',
	query: 'Query',
	result: 'Result',
	challenge: 'Challenge',
	playground: 'Playground',
	back: 'Back',
	next: 'Next',
	finish: 'Finish',
	solution: 'Show solution',
	restart: 'Restart',
	runHint: 'Press Run or Ctrl/Cmd + Enter. Explain shows how the query will be executed. Reset restores the data.',
	empty: 'Run a query to see the result.',
	correct: 'Correct!',
	wrong: 'Not yet.',
	done: 'Challenge complete',
	perfect: 'What you did well',
	optimize: 'What to optimize',
	nextSteps: 'Next steps',
	search: 'Search tables and columns…',
	peek: 'SELECT 10 rows',
	sandbox: 'Training database · runs in your browser · the site database is not used',
};

const MAX_SHOWN = 200;
const MAX_CELL = 300;
const count = ( n, word ) => `${ n.toLocaleString( 'en-US' ) } ${ word }${ n === 1 ? '' : 's' }`;

/** Table with the rows of a result. */
function grid( result ) {
	const wrap = el( 'div', 'forwp-ac-sql__grid-wrap' );
	const table = el( 'table', 'forwp-ac-sql__grid' );
	const head = el( 'tr' );
	result.columns.forEach( ( name ) => {
		const th = el( 'th', '', name );
		th.scope = 'col';
		head.append( th );
	} );
	const thead = el( 'thead' );
	thead.append( head );
	const body = el( 'tbody' );
	result.rows.slice( 0, MAX_SHOWN ).forEach( ( row, r ) => {
		const tr = el( 'tr' );
		row.forEach( ( value, c ) => {
			const td = el( 'td', '', value === null ? 'NULL' : value.length > MAX_CELL ? `${ value.slice( 0, MAX_CELL ) }…` : value );
			if ( value === null ) {
				td.className = 'is-null';
			} else if ( typeof result.values[ r ][ c ] !== 'string' ) {
				td.className = 'is-number';
			}
			if ( result.isPlan ) {
				const name = result.columns[ c ];
				if ( ( name === 'type' && value === 'ALL' ) || ( name === 'Extra' && /filesort|temporary/.test( value || '' ) ) ) {
					td.className = 'is-bad';
				} else if ( ( name === 'type' && /^(const|eq_ref|ref)$/.test( value || '' ) ) || ( name === 'Extra' && value === 'Using index' ) ) {
					td.className = 'is-good';
				}
			}
			tr.append( td );
		} );
		body.append( tr );
	} );
	table.append( thead, body );
	wrap.append( table );
	return wrap;
}

function renderResult( result, echo ) {
	const box = el( 'div', 'forwp-ac-sql__result' );
	if ( echo ) {
		box.append( el( 'div', 'forwp-ac-sql__echo', `mysql> ${ result.sql.replace( /\s+/g, ' ' ) }` ) );
	}
	if ( result.kind === 'error' ) {
		box.append(
			result.code
				? el( 'div', 'forwp-ac-sql__error', `ERROR ${ result.code } (${ result.state }): ${ result.message }` )
				: el( 'div', 'forwp-ac-sql__limit', result.message )
		);
		return box;
	}
	const summary = el( 'div', 'forwp-ac-sql__summary' );
	if ( result.kind === 'ok' ) {
		box.append( el( 'div', 'forwp-ac-sql__ok', result.message ) );
		summary.append( result.info || '' );
	} else {
		if ( result.rows.length ) {
			box.append( grid( result ) );
		}
		summary.append( result.rows.length ? `${ count( result.rows.length, 'row' ) } in set` : 'Empty set' );
		if ( result.rows.length > MAX_SHOWN ) {
			summary.append( ` (first ${ MAX_SHOWN } shown)` );
		}
	}
	if ( result.examined ) {
		summary.append( summary.textContent ? ' · ' : '', el( 'b', '', count( result.examined, 'row' ) ), ' examined' );
	}
	box.append( summary );
	( result.notes || [] ).forEach( ( note ) => box.append( el( 'div', 'forwp-ac-sql__note', note ) ) );
	return box;
}

/** Side panel: tables, columns, indexes. */
function createTables( getDb, onPeek ) {
	const root = el( 'aside', 'forwp-ac-gql__docs' );
	root.setAttribute( 'aria-label', L.tables );
	const head = el( 'div', 'forwp-ac-gql__docs-head' );
	head.append( el( 'strong', 'forwp-ac-gql__docs-title', L.tables ) );
	const search = el( 'input', 'forwp-ac-gql__docs-search' );
	search.type = 'search';
	search.placeholder = L.search;
	search.setAttribute( 'aria-label', L.search );
	const body = el( 'div', 'forwp-ac-gql__docs-body' );
	root.append( head, search, body );
	const open = new Set();

	const render = () => {
		if ( root.hidden ) {
			return;
		}
		body.textContent = '';
		const filter = search.value.trim().toLowerCase();
		getDb().sorted().forEach( ( table ) => {
			const hit = table.name.toLowerCase().includes( filter );
			const cols = table.cols.filter( ( c ) => hit || c.name.toLowerCase().includes( filter ) );
			if ( ! hit && ! cols.length ) {
				return;
			}
			const box = el( 'details', 'forwp-ac-sql__table' );
			box.open = open.has( table.name ) || Boolean( filter && ! hit );
			box.addEventListener( 'toggle', () => ( box.open ? open.add( table.name ) : open.delete( table.name ) ) );
			const summary = el( 'summary', '', table.name );
			summary.append( ' ', el( 'small', '', table.rows.length.toLocaleString( 'en-US' ) ) );
			box.append( summary );
			cols.forEach( ( c ) => {
				const row = el( 'div', 'forwp-ac-sql__col', c.name );
				row.append( ' ', el( 'small', '', typeName( c ) ) );
				box.append( row );
			} );
			box.append( el( 'div', 'forwp-ac-gql__docs-label', 'Indexes' ) );
			table.indexes.forEach( ( x ) => {
				const parts = x.parts.map( ( p ) => table.cols[ p.i ].name + ( p.len ? `(${ p.len })` : '' ) ).join( ', ' );
				box.append( el( 'div', 'forwp-ac-sql__key', x.name === 'PRIMARY' ? `PRIMARY (${ parts })` : `${ x.name } (${ parts })` ) );
			} );
			const peek = button( 'forwp-ac-gql__btn--ghost forwp-ac-sql__peek', L.peek );
			peek.addEventListener( 'click', () => onPeek( table.name ) );
			box.append( peek );
			body.append( box );
		} );
	};
	search.addEventListener( 'input', render );
	return { el: root, render };
}

/**
 * @param {HTMLElement} root    .forwp-ac-sql element.
 * @param {Object}      payload { slug, profile, sql, data, showTables }.
 */
export function initSqlTerminal( root, payload ) {
	const profile = payload.profile || {};
	const steps = Array.isArray( profile.steps ) ? profile.steps : [];
	const isChallenge = steps.length > 0;
	const storageKey = `forwp-ac-sql:${ payload.slug }`;
	const db = new Database( { sql: payload.sql, data: payload.data } );

	const saved = ( isChallenge && storageGet( storageKey ) ) || {};
	const state = {
		step: Math.min( Number( saved.step ) || 0, Math.max( 0, steps.length - 1 ) ),
		done: new Set( saved.done || [] ),
		drafts: saved.drafts || {},
		attempts: {},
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

	const toolbar = el( 'div', 'forwp-ac-gql__toolbar' );
	const runBtn = button( 'forwp-ac-gql__btn--run', `▶ ${ L.run }`, { title: 'Ctrl/Cmd + Enter' } );
	const explainBtn = button( 'forwp-ac-gql__btn--ghost', L.explain );
	const resetBtn = button( 'forwp-ac-gql__btn--ghost', L.reset, { title: L.resetTitle } );
	const tablesBtn = button( 'forwp-ac-gql__btn--ghost', L.tables );
	toolbar.append( runBtn, explainBtn, resetBtn, el( 'span', 'forwp-ac-gql__spacer' ), tablesBtn );

	const layout = el( 'div', 'forwp-ac-gql__layout' );
	const main = el( 'div', 'forwp-ac-gql__col' );
	const editor = createEditor( 'sql', L.query, () => run(), highlightSql );
	const results = el( 'div', 'forwp-ac-sql__results' );
	results.setAttribute( 'aria-live', 'polite' );
	results.tabIndex = 0;
	main.append( el( 'div', 'forwp-ac-gql__pane-label', L.query ), editor.el, el( 'div', 'forwp-ac-gql__pane-label', L.result ), results );

	const tables = createTables( () => db, ( name ) => show( db.run( `SELECT * FROM ${ name } LIMIT 10` ) ) );

	const tour = el( 'aside', 'forwp-ac-gql__tour' );
	tour.setAttribute( 'aria-live', 'polite' );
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
	tour.append( el( 'div', 'forwp-ac-gql__kicker', isChallenge ? L.challenge : L.playground ), progress, stepTitle, stepBody, feedback, actions );
	layout.append( tables.el, main, tour );

	const statusbar = el( 'div', 'forwp-ac-gql__statusbar' );
	const statusRight = el( 'span' );
	statusbar.append( el( 'span', '', `MySQL 8 · ${ L.sandbox } · NOW() = ${ db.now }` ), statusRight );
	shell.append( toolbar, layout, statusbar );

	const toggleTables = ( open ) => {
		tables.el.hidden = ! open;
		tablesBtn.setAttribute( 'aria-pressed', String( open ) );
		root.classList.toggle( 'forwp-ac-gql--docs-open', open );
		tables.render();
	};

	// ----- Helpers -----
	const currentStep = () => ( isChallenge ? steps[ state.step ] : null );
	const starterFor = ( step ) => step?.starter ?? profile.starter ?? 'SELECT 1;';

	/** Every step starts from the original data plus its own `setup`. */
	const resetData = ( step ) => {
		db.reset();
		const setup = step?.setup ?? profile.setup;
		if ( setup ) {
			const failed = db.run( setup ).find( ( r ) => r.kind === 'error' );
			if ( failed ) {
				// eslint-disable-next-line no-console
				console.error( '[4WP SQL] setup:', failed.message );
			}
		}
		tables.render();
	};

	const clearResults = () => {
		results.textContent = '';
		results.append( el( 'span', 'forwp-ac-gql__placeholder', L.empty ) );
		editor.markErrors( [] );
	};

	const show = ( list ) => {
		results.textContent = '';
		if ( ! list.length ) {
			clearResults();
			return;
		}
		list.forEach( ( result ) => results.append( renderResult( result, list.length > 1 ) ) );
		results.scrollTop = 0;
	};

	const showFeedback = ( kind, title, lines = [] ) => {
		feedback.hidden = false;
		feedback.className = `forwp-ac-gql__feedback forwp-ac-gql__feedback--${ kind }`;
		feedback.textContent = '';
		feedback.append( el( 'strong', '', title ) );
		if ( lines.length ) {
			const ul = el( 'ul' );
			lines.forEach( ( line ) => ul.append( el( 'li', '', line ) ) );
			feedback.append( ul );
		}
	};

	const renderStep = () => {
		feedback.hidden = true;
		stepBody.textContent = '';
		const step = currentStep();
		if ( ! isChallenge ) {
			stepTitle.textContent = profile.title || 'SQL';
			if ( profile.description ) {
				stepBody.append( el( 'p', '', profile.description ) );
			}
			stepBody.append( el( 'p', 'forwp-ac-gql__muted', L.runHint ) );
			actions.hidden = true;
			return;
		}
		if ( state.finished ) {
			renderCompletion();
			return;
		}
		progress.textContent = `Step ${ state.step + 1 } of ${ steps.length }`;
		statusRight.textContent = progress.textContent;
		stepTitle.textContent = step.title || progress.textContent;
		if ( step.hint ) {
			stepBody.append( el( 'p', '', step.hint ) );
		}
		if ( step.body ) {
			stepBody.append( el( 'p', 'forwp-ac-gql__muted', step.body ) );
		}
		backBtn.disabled = state.step === 0;
		nextBtn.disabled = Boolean( step.check ) && ! state.done.has( state.step );
		nextBtn.textContent = state.step === steps.length - 1 ? L.finish : L.next;
		paintSolution();
		if ( state.done.has( state.step ) ) {
			showFeedback( 'ok', L.correct, step.feedback_correct ? [ step.feedback_correct ] : [] );
		}
		resetData( step );
		editor.value = state.drafts[ state.step ] ?? starterFor( step );
		clearResults();
	};

	const paintSolution = () => {
		const step = currentStep();
		solutionBtn.hidden = ! step?.solution || state.done.has( state.step ) || ( state.attempts[ state.step ] || 0 ) < ( step.reveal_after_attempts ?? 2 );
	};

	const renderCompletion = () => {
		const completion = profile.completion || {};
		progress.textContent = '';
		statusRight.textContent = L.done;
		stepTitle.textContent = L.done;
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
		const source = editor.value;
		const list = db.run( source );
		show( list );
		const result = list[ list.length - 1 ];
		editor.markErrors( result?.kind === 'error' && result.line ? [ result.line ] : [] );
		tables.render();

		const step = currentStep();
		if ( ! step?.check || state.finished ) {
			return;
		}
		state.drafts[ state.step ] = source;
		const needsSolution = ( step.check.must || [] ).some( ( rule ) => 'result' in rule );
		const verdict = checkStep( step, { source, result, db, solution: needsSolution ? db.run( step.solution ).pop() : null } );
		if ( verdict.ok ) {
			state.done.add( state.step );
			nextBtn.disabled = false;
			showFeedback( 'ok', L.correct, step.feedback_correct ? [ step.feedback_correct ] : [] );
		} else if ( ! state.done.has( state.step ) ) {
			state.attempts[ state.step ] = ( state.attempts[ state.step ] || 0 ) + 1;
			showFeedback( 'warn', L.wrong, [ ...( step.feedback_wrong ? [ step.feedback_wrong ] : [] ), ...verdict.issues ] );
		}
		paintSolution();
		persist();
	}

	// ----- Events -----
	runBtn.addEventListener( 'click', run );

	explainBtn.addEventListener( 'click', () => {
		// EXPLAIN every statement that has a plan; the data stays as it is.
		const list = db.explain( editor.value );
		show( list );
		const failed = list.find( ( r ) => r.kind === 'error' );
		editor.markErrors( failed?.line ? [ failed.line ] : [] );
	} );

	resetBtn.addEventListener( 'click', () => {
		const step = currentStep();
		resetData( step );
		if ( ! state.finished ) {
			editor.value = starterFor( step );
			delete state.drafts[ state.step ];
			persist();
		}
		clearResults();
	} );

	tablesBtn.addEventListener( 'click', () => toggleTables( tables.el.hidden ) );

	editor.textarea.addEventListener( 'input', () => {
		if ( isChallenge && ! state.finished ) {
			state.drafts[ state.step ] = editor.value;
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
			Object.assign( state, { finished: false, step: 0, done: new Set(), drafts: {}, attempts: {} } );
		} else if ( state.step >= steps.length - 1 ) {
			state.finished = true;
		} else {
			state.step += 1;
		}
		persist();
		renderStep();
	} );

	solutionBtn.addEventListener( 'click', () => {
		editor.value = currentStep().solution;
		editor.textarea.focus();
	} );

	toggleTables( Boolean( payload.showTables ) );
	if ( ! isChallenge ) {
		resetData( null );
		editor.value = starterFor( null );
		clearResults();
	}
	renderStep();
	root.classList.add( 'is-ready' );
}
