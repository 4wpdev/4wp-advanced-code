/**
 * Scenario state for the terminal simulator.
 *
 * Profile (all optional, backward compatible):
 *   "state":    { "repo": false, "file.index.php": "untracked" }  — initial state (flat keys)
 *   "persist":  "session" | "none" (default "session")            — temporary memory between reloads
 *   "stateKey": "any-id"                                           — share memory between terminals (default: profile slug)
 *
 * Command entry:
 *   "variants": [ { "when": { "repo": false }, "output": "...", "tip": "...", "set": {...} } ]
 *   "set":      { "repo": true, "commits": "+1", "user.name": "{value}" }
 *   "reset":    true — restore the initial state
 */

const STORAGE_PREFIX = 'forwp-ac-terminal-state:';

function storage() {
	try {
		return window.sessionStorage;
	} catch ( e ) {
		return null;
	}
}

/**
 * @param {object} data Profile JSON.
 * @return {{ get: function(): object, apply: function(object): void, reset: function(): void }}
 */
export function createTerminalState( data ) {
	const initial =
		data && typeof data.state === 'object' && data.state ? { ...data.state } : {};
	const persist = ( data?.persist || 'session' ) !== 'none';
	const key = STORAGE_PREFIX + String( data?.stateKey || data?.profile || 'default' );

	let state = { ...initial };

	if ( persist && storage() ) {
		try {
			const saved = JSON.parse( storage().getItem( key ) || 'null' );
			if ( saved && typeof saved === 'object' ) {
				state = { ...initial, ...saved };
			}
		} catch ( e ) {
			// Corrupted storage: start clean.
		}
	}

	function save() {
		if ( persist && storage() ) {
			try {
				storage().setItem( key, JSON.stringify( state ) );
			} catch ( e ) {
				// Quota / private mode: keep in memory only.
			}
		}
	}

	return {
		get() {
			return state;
		},

		/**
		 * Apply a matched command: reset and/or "set" mutations.
		 *
		 * @param {{ reset?: boolean, set?: object|null }} result Matched command.
		 */
		apply( result ) {
			if ( ! result ) {
				return;
			}
			if ( result.reset ) {
				state = { ...initial };
			}
			if ( result.set && typeof result.set === 'object' ) {
				Object.keys( result.set ).forEach( ( name ) => {
					const value = result.set[ name ];
					// "+1" / "-1": numeric step.
					if ( typeof value === 'string' && /^[+-]\d+$/.test( value ) ) {
						state[ name ] = ( Number( state[ name ] ) || 0 ) + Number( value );
						return;
					}
					state[ name ] = value;
				} );
			}
			save();
		},

		reset() {
			state = { ...initial };
			save();
		},
	};
}

/**
 * Does the state satisfy a "when" condition?
 * Values: exact match; "~" — non-empty; "!" — empty / false / 0; ">0" — number above zero.
 *
 * @param {object|undefined} when  Condition.
 * @param {object}           state Current state.
 * @return {boolean}
 */
export function stateMatches( when, state ) {
	if ( ! when || typeof when !== 'object' ) {
		return true;
	}
	return Object.keys( when ).every( ( name ) => {
		const expected = when[ name ];
		const actual = state ? state[ name ] : undefined;
		if ( expected === '~' ) {
			return actual !== undefined && actual !== null && actual !== '' && actual !== false && actual !== 0;
		}
		if ( expected === '!' ) {
			return ! actual;
		}
		if ( typeof expected === 'string' && /^>\d+$/.test( expected ) ) {
			return ( Number( actual ) || 0 ) > Number( expected.slice( 1 ) );
		}
		return actual === expected;
	} );
}
