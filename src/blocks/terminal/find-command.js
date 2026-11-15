import { stateMatches } from './terminal-state.js';

/**
 * Resolve documentation URL from a command entry and optional profile docBase.
 *
 * @param {object}      entry       Command definition.
 * @param {object|null} profileMeta Profile-level options (docBase).
 * @return {string}
 */
function resolveDocUrl( entry, profileMeta ) {
	const raw =
		entry.doc ?? entry.docUrl ?? entry.documentation ?? '';
	const str = String( raw ).trim();

	if ( ! str ) {
		return '';
	}

	if ( /^https?:\/\//i.test( str ) || str.startsWith( '#' ) ) {
		return str;
	}

	if ( str.startsWith( '/' ) ) {
		return str;
	}

	const base = String( profileMeta?.docBase || '' ).trim();
	if ( base ) {
		return `${ base.replace( /\/$/, '' ) }/${ str.replace( /^\//, '' ) }`;
	}

	return '';
}

/**
 * @param {object}      entry       Command definition.
 * @param {object|null} profileMeta Profile-level options.
 * @return {string}
 */
function resolveDocLabel( entry, profileMeta ) {
	const label =
		entry.docLabel ??
		entry.documentationLabel ??
		profileMeta?.docLabel ??
		'';
	return String( label ).trim();
}

/**
 * Emulation / streaming fields from a command entry.
 *
 * @param {object} entry Command definition.
 * @return {{ emulate: boolean, lineDelayMs: number, startDelayMs: number, lines: Array<object>|null }}
 */
function resolveEmulate( entry ) {
	const emulateCfg =
		entry && typeof entry.emulate === 'object' && entry.emulate
			? entry.emulate
			: null;
	const lineDelayMs = Number(
		entry?.lineDelayMs ??
			emulateCfg?.lineDelayMs ??
			emulateCfg?.delayMs ??
			0
	);
	const startDelayMs = Number(
		entry?.startDelayMs ?? emulateCfg?.startDelayMs ?? ( lineDelayMs || 0 )
	);
	const emulateFlag =
		entry?.emulate === true ||
		!! emulateCfg ||
		lineDelayMs > 0 ||
		( Array.isArray( entry?.lines ) && entry.lines.length > 0 );

	return {
		emulate: !! emulateFlag,
		lineDelayMs: lineDelayMs > 0 ? lineDelayMs : 280,
		startDelayMs: startDelayMs > 0 ? startDelayMs : lineDelayMs > 0 ? lineDelayMs : 180,
		lines: Array.isArray( entry?.lines ) ? entry.lines : null,
	};
}

/**
 * Match "pattern" against input.
 * - No placeholders: prefix match (legacy), {param} = 4th word.
 * - Placeholders: "git config --global user.name {value}" — {name} captures one token or a quoted string,
 *   {name...} captures the rest of the line. Literal parts are case-insensitive.
 *
 * @param {string} pattern Entry pattern.
 * @param {string} input   Trimmed user input.
 * @return {object|null} Captures, or null when it does not match.
 */
function matchPattern( pattern, input ) {
	const source = String( pattern );
	if ( ! /\{[a-z_]\w*(?:\.\w+)*(\.\.\.)?\}/i.test( source ) ) {
		if ( ! input.toLowerCase().startsWith( source.toLowerCase() ) ) {
			return null;
		}
		return { param: input.split( /\s+/ )[ 3 ] || '' };
	}

	const names = [];
	let regex = '';
	let last = 0;
	const re = /\{([a-z_]\w*(?:\.\w+)*)(\.\.\.)?\}/gi;
	let m;
	while ( ( m = re.exec( source ) ) !== null ) {
		regex += source
			.slice( last, m.index )
			.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' )
			.replace( /\s+/g, '\\s+' );
		names.push( m[ 1 ] );
		regex += m[ 2 ] ? '(.+)' : '(?:"([^"]*)"|\'([^\']*)\'|(\\S+))';
		last = m.index + m[ 0 ].length;
	}
	regex += source
		.slice( last )
		.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' )
		.replace( /\s+/g, '\\s+' );

	const found = new RegExp( `^${ regex }$`, 'i' ).exec( input );
	if ( ! found ) {
		return null;
	}

	const captures = {};
	let group = 1;
	re.lastIndex = 0;
	let n;
	let index = 0;
	while ( ( n = re.exec( source ) ) !== null ) {
		if ( n[ 2 ] ) {
			captures[ names[ index ] ] = ( found[ group ] || '' ).trim();
			group += 1;
		} else {
			captures[ names[ index ] ] =
				found[ group ] ?? found[ group + 1 ] ?? found[ group + 2 ] ?? '';
			group += 3;
		}
		index += 1;
	}
	return captures;
}

/**
 * Replace {capture}, {state.key} and {name|basename} in a string.
 * Filter "basename": last path segment without ".git" (git clone <url> → folder name).
 *
 * @param {string} text     Template.
 * @param {object} captures Captured values.
 * @param {object} state    Scenario state.
 * @return {string}
 */
function render( text, captures, state ) {
	return String( text ?? '' ).replace(
		/\{(state\.)?([a-z_][\w.]*)(\|basename)?\}/gi,
		( all, isState, name, filter ) => {
			let value;
			if ( isState ) {
				value = state ? state[ name ] : undefined;
				value = value === undefined || value === null ? '' : String( value );
			} else if ( Object.prototype.hasOwnProperty.call( captures, name ) ) {
				value = String( captures[ name ] );
			} else {
				return all;
			}
			if ( filter ) {
				value = value.replace( /[\/]+$/, '' ).split( /[\/:]/ ).pop().replace( /\.git$/i, '' );
			}
			return value;
		}
	);
}

/**
 * Build the result for a matched entry: variant by state, templates, state changes.
 *
 * @param {object} entry       Command definition.
 * @param {object} captures    Captured values.
 * @param {object} state       Scenario state.
 * @param {object} profileMeta Profile-level options.
 * @return {object}
 */
function buildResult( entry, captures, state, profileMeta ) {
	const variants = Array.isArray( entry.variants ) ? entry.variants : [];
	const variant = variants.find( ( v ) => v && stateMatches( v.when, state ) ) || null;
	const source = variant ? { ...entry, ...variant } : entry;

	let set = null;
	if ( source.set && typeof source.set === 'object' ) {
		set = {};
		Object.keys( source.set ).forEach( ( name ) => {
			const value = source.set[ name ];
			set[ name ] = typeof value === 'string' ? render( value, captures, state ) : value;
		} );
	}

	return {
		output: render( source.output, captures, state ),
		tip: render( source.tip || '', captures, state ),
		slug: entry.slug || 'help',
		doc: resolveDocUrl( source, profileMeta ),
		docLabel: resolveDocLabel( source, profileMeta ),
		set,
		reset: !! source.reset,
		...resolveEmulate( source ),
	};
}

/**
 * Match user input against terminal profile command entries.
 * Exact "command" first, then "pattern" entries in profile order.
 *
 * @param {string}        inputCommand User input.
 * @param {Array<object>} commands     Command definitions.
 * @param {object}        profileMeta  Optional profile fields (docBase, docLabel).
 * @param {object}        state        Scenario state (terminal-state.js).
 * @return {{ output: string, tip: string, slug: string, doc: string, docLabel: string, set: object|null, reset: boolean, emulate: boolean, lineDelayMs: number, startDelayMs: number, lines: Array<object>|null }}
 */
export function findCommand( inputCommand, commands, profileMeta = {}, state = {} ) {
	const input = String( inputCommand || '' ).trim().replace( /\s+/g, ' ' );
	const command = input.toLowerCase();
	const list = Array.isArray( commands ) ? commands : [];

	// Case-sensitive first (git branch -d ≠ -D), then case-insensitive.
	const exactMatch =
		list.find(
			( c ) => typeof c.command === 'string' && c.command.replace( /\s+/g, ' ' ) === input
		) ||
		list.find(
			( c ) =>
				typeof c.command === 'string' &&
				c.command.toLowerCase().replace( /\s+/g, ' ' ) === command
		);
	if ( exactMatch ) {
		return buildResult( exactMatch, {}, state, profileMeta );
	}

	for ( const entry of list ) {
		if ( typeof entry.pattern !== 'string' ) {
			continue;
		}
		const captures = matchPattern( entry.pattern, input );
		if ( captures ) {
			return buildResult( entry, captures, state, profileMeta );
		}
	}

	const fallback = profileMeta?.fallback;
	if ( fallback && typeof fallback.output === 'string' && fallback.output !== '' ) {
		return buildResult(
			{ ...fallback, slug: 'help', set: null, reset: false },
			{ input },
			state,
			profileMeta
		);
	}

	return {
		output: `Error: '${ inputCommand }' is not a registered command.\nType 'help' to see available commands.`,
		tip: 'Check command spelling or browse categories in the sidebar.',
		slug: 'help',
		doc: '',
		docLabel: '',
		set: null,
		reset: false,
		emulate: false,
		lineDelayMs: 0,
		startDelayMs: 0,
		lines: null,
	};
}
