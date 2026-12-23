<?php
/**
 * Server-side render for the SQL Terminal block.
 *
 * Prints the shell, the first task and the starter query (readable without JS),
 * plus a JSON payload with the profile and the training database for view.js.
 *
 * @package ForWP\AdvancedCode
 */

namespace ForWP\AdvancedCode\Blocks;

use ForWP\AdvancedCode\Sql_Profiles;

defined( 'ABSPATH' ) || exit;

/**
 * SQL Terminal markup.
 */
class Sql_Block_Render {

	/**
	 * @param array<string, mixed> $attributes Block attributes.
	 * @param string               $content    Saved content (unused).
	 * @param \WP_Block            $block      Block instance.
	 */
	public static function render( array $attributes, string $content, \WP_Block $block ): string {
		unset( $content, $block );

		$slug     = Sql_Profiles::sanitize_slug( (string) ( $attributes['profile'] ?? 'wordpress-playground' ) );
		$profile  = Sql_Profiles::get_profile( $slug );
		$database = $profile ? Sql_Profiles::get_database( (string) ( $profile['database'] ?? 'wordpress-training' ) ) : null;

		if ( ! $profile || ! $database ) {
			if ( current_user_can( 'edit_posts' ) ) {
				return '<div class="forwp-ac-gql-missing">' . esc_html(
					sprintf(
						/* translators: %s: profile slug */
						__( '4WP SQL Terminal: profile or database "%s" not found.', '4wp-advanced-code' ),
						$slug
					)
				) . '</div>';
			}
			return '';
		}

		$steps   = is_array( $profile['steps'] ?? null ) ? $profile['steps'] : array();
		$first   = $steps[0] ?? array();
		$title   = (string) ( $profile['title'] ?? $slug );
		$starter = (string) ( $first['starter'] ?? $profile['starter'] ?? 'SELECT 1;' );
		$hint    = (string) ( $first['hint'] ?? $profile['description'] ?? '' );

		$payload = wp_json_encode(
			array(
				'slug'       => $slug,
				'profile'    => $profile,
				'sql'        => $database['sql'],
				'data'       => $database['data'],
				'showTables' => ! empty( $attributes['showTables'] ),
			),
			JSON_HEX_TAG | JSON_HEX_AMP | JSON_UNESCAPED_UNICODE
		);

		$classes = 'forwp-ac-gql forwp-ac-sql' . ( $steps ? ' forwp-ac-gql--challenge' : ' forwp-ac-gql--playground' );

		ob_start();
		?>
		<div class="wp-block-forwp-advanced-code-sql">
			<div class="<?php echo esc_attr( $classes ); ?>" data-forwp-sql>
				<div class="forwp-ac-gql__shell">
					<div class="forwp-ac-gql__titlebar">
						<span class="forwp-ac-gql__dot forwp-ac-gql__dot--red"></span>
						<span class="forwp-ac-gql__dot forwp-ac-gql__dot--yellow"></span>
						<span class="forwp-ac-gql__dot forwp-ac-gql__dot--green"></span>
						<span class="forwp-ac-gql__title"><?php echo esc_html( 'mysql> ' . $title ); ?></span>
					</div>
					<div class="forwp-ac-gql__ssr">
						<?php if ( '' !== $hint ) : ?>
							<p class="forwp-ac-gql__ssr-hint"><?php echo esc_html( $hint ); ?></p>
						<?php endif; ?>
						<pre class="forwp-ac-gql__ssr-code"><code class="language-sql"><?php echo esc_html( $starter ); ?></code></pre>
						<noscript><p><?php esc_html_e( 'Enable JavaScript to run queries.', '4wp-advanced-code' ); ?></p></noscript>
					</div>
				</div>
				<script type="application/json" class="forwp-ac-sql__payload"><?php echo $payload; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- JSON with HEX_TAG/AMP flags. ?></script>
			</div>
		</div>
		<?php
		return (string) ob_get_clean();
	}
}
