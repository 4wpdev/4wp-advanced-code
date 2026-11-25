<?php
/**
 * GraphQL Terminal profiles and training schemas (read-only JSON / SDL files).
 *
 * Everything runs in the browser: PHP only reads files and prints them into the page.
 *
 * @package ForWP\AdvancedCode
 */

namespace ForWP\AdvancedCode;

defined( 'ABSPATH' ) || exit;

/**
 * Loads profiles from assets/data/graphql/profiles and schemas from assets/data/graphql/schemas.
 */
class Graphql_Profiles {

	/**
	 * Bundled profiles directory.
	 */
	public static function profiles_dir(): string {
		/**
		 * Filters the GraphQL profiles directory.
		 *
		 * @param string $dir Absolute path with trailing slash.
		 */
		return trailingslashit( (string) apply_filters( 'forwp_ac_graphql_profiles_dir', FORWP_ADVANCED_CODE_PATH . 'assets/data/graphql/profiles/' ) );
	}

	/**
	 * Bundled schemas directory ({name}.graphql + {name}.json sample data).
	 */
	public static function schemas_dir(): string {
		/**
		 * Filters the GraphQL training schemas directory.
		 *
		 * @param string $dir Absolute path with trailing slash.
		 */
		return trailingslashit( (string) apply_filters( 'forwp_ac_graphql_schemas_dir', FORWP_ADVANCED_CODE_PATH . 'assets/data/graphql/schemas/' ) );
	}

	/**
	 * @param string $slug Raw slug.
	 */
	public static function sanitize_slug( string $slug ): string {
		return (string) preg_replace( '/[^a-z0-9_-]/', '', strtolower( $slug ) );
	}

	/**
	 * Profiles for the editor dropdown.
	 *
	 * @return array<int, array{slug:string,title:string,steps:int,description:string}>
	 */
	public static function list_profiles(): array {
		$out   = array();
		$files = glob( self::profiles_dir() . '*.json' );

		foreach ( is_array( $files ) ? $files : array() as $file ) {
			$slug = basename( $file, '.json' );
			if ( '_' === substr( $slug, 0, 1 ) ) {
				continue;
			}
			$data = self::get_profile( $slug );
			if ( ! $data ) {
				continue;
			}
			$out[] = array(
				'slug'        => $slug,
				'title'       => (string) ( $data['title'] ?? $slug ),
				'description' => (string) ( $data['description'] ?? '' ),
				'steps'       => is_array( $data['steps'] ?? null ) ? count( $data['steps'] ) : 0,
			);
		}

		/**
		 * Filters the profile list shown in the block editor (add LMS profiles here).
		 *
		 * @param array $out Profiles: slug, title, description, steps.
		 */
		return (array) apply_filters( 'forwp_ac_graphql_profiles', $out );
	}

	/**
	 * @param string $slug Profile slug.
	 * @return array<string, mixed>|null
	 */
	public static function get_profile( string $slug ): ?array {
		$slug = self::sanitize_slug( $slug );
		if ( '' === $slug ) {
			return null;
		}

		/**
		 * Return profile data to serve $slug without a file (e.g. LMS4WP lesson data). null = read the file.
		 *
		 * @param array|null $data Profile data.
		 * @param string     $slug Profile slug.
		 */
		$data = apply_filters( 'forwp_ac_graphql_profile_data', null, $slug );
		if ( is_array( $data ) ) {
			return $data;
		}

		return self::read_json( self::profiles_dir() . $slug . '.json' );
	}

	/**
	 * @param string $name Schema name.
	 * @return array{sdl:string,data:array<string,mixed>}|null
	 */
	public static function get_schema( string $name ): ?array {
		$name = self::sanitize_slug( $name );
		if ( '' === $name ) {
			return null;
		}

		/**
		 * Return { sdl, data } to provide a schema without files. null = read the files.
		 *
		 * @param array|null $schema Schema.
		 * @param string     $name   Schema name.
		 */
		$schema = apply_filters( 'forwp_ac_graphql_schema', null, $name );
		if ( is_array( $schema ) && isset( $schema['sdl'] ) ) {
			return array(
				'sdl'  => (string) $schema['sdl'],
				'data' => is_array( $schema['data'] ?? null ) ? $schema['data'] : array(),
			);
		}

		$sdl_file = self::schemas_dir() . $name . '.graphql';
		if ( ! is_readable( $sdl_file ) ) {
			return null;
		}

		return array(
			'sdl'  => (string) file_get_contents( $sdl_file ), // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
			'data' => self::read_json( self::schemas_dir() . $name . '.json' ) ?? array(),
		);
	}

	/**
	 * @param string $file Absolute path.
	 * @return array<string, mixed>|null
	 */
	private static function read_json( string $file ): ?array {
		if ( ! is_readable( $file ) ) {
			return null;
		}
		$data = json_decode( (string) file_get_contents( $file ), true ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents

		return is_array( $data ) ? $data : null;
	}
}
