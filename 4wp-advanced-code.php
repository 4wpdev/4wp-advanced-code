<?php
/**
 * Plugin Name:       4WP Advanced Code
 * Plugin URI:        https://4wp.dev/
 * Description:       Enhanced Code block, Terminal, IDE wizard, and Mermaid Diagrams with SVG/PNG SEO.
 * Version:           2.8.0
 * Requires at least: 6.4
 * Requires PHP:      7.4
 * Author:            4wpdev
 * License:           GPL v2 or later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       4wp-advanced-code
 *
 * @package ForWP\AdvancedCode
 */

defined( 'ABSPATH' ) || exit;

define( 'FORWP_ADVANCED_CODE_VERSION', '2.8.0' );
define( 'FORWP_ADVANCED_CODE_MERMAID_VERSION', '2.7.0' );
define( 'FORWP_ADVANCED_CODE_FILE', __FILE__ );
define( 'FORWP_ADVANCED_CODE_PATH', plugin_dir_path( __FILE__ ) );
define( 'FORWP_ADVANCED_CODE_URL', plugin_dir_url( __FILE__ ) );

require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-block-wrapper.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-seo-handler.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-modules.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-block-category.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-settings.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-terminal-rest.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-terminal-import-registry.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-terminal-profiles.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-terminal-post-meta.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-terminal-compiler.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-terminal-upgrade.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/blocks/class-terminal-block-render.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-terminal-block-runtime.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-terminal-admin.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-ide-catalog.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-ide-quiz.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-ide-rest.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-ide-seo-handler.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-terminal-seo-handler.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/blocks/class-ide-block-render.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/blocks/class-diagram-block-render.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-diagram-settings.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-diagram-assets.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-diagram-images.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-diagram-rest.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-diagram-seo.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-diagram-markdown.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-drive-capabilities.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-graphql-profiles.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/blocks/class-graphql-block-render.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-sql-profiles.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/blocks/class-sql-block-render.php';
require_once FORWP_ADVANCED_CODE_PATH . 'includes/class-blocks.php';

ForWP\AdvancedCode\Block_Category::init();
ForWP\AdvancedCode\Block_Wrapper::init();
ForWP\AdvancedCode\Seo_Handler::init();
ForWP\AdvancedCode\Settings::init();
ForWP\AdvancedCode\Terminal_Post_Meta::init();
ForWP\AdvancedCode\Terminal_Block_Runtime::init();
ForWP\AdvancedCode\Terminal_Upgrade::init();
ForWP\AdvancedCode\Terminal_Rest::init();
ForWP\AdvancedCode\Terminal_Admin::init();
ForWP\AdvancedCode\Ide_Rest::init();
ForWP\AdvancedCode\Ide_Seo_Handler::init();
ForWP\AdvancedCode\Terminal_Seo_Handler::init();
ForWP\AdvancedCode\Diagram_Settings::init();
ForWP\AdvancedCode\Diagram_Assets::init();
ForWP\AdvancedCode\Diagram_Images::init();
ForWP\AdvancedCode\Diagram_Rest::init();
ForWP\AdvancedCode\Diagram_Seo::init();
ForWP\AdvancedCode\Diagram_Markdown::init();
ForWP\AdvancedCode\Drive_Capabilities::init();
ForWP\AdvancedCode\Blocks::init();

add_action(
	'init',
	static function (): void {
		if ( ForWP\AdvancedCode\Modules::is_code_enabled() ) {
			register_block_type( FORWP_ADVANCED_CODE_PATH . 'block.json' );
		}
	},
	20
);

add_action( 'wp_enqueue_scripts', 'forwp_advanced_code_enqueue_frontend_assets' );

/**
 * Enqueue frontend assets when the page contains code blocks.
 */
function forwp_advanced_code_enqueue_frontend_assets(): void {
	if ( ! ForWP\AdvancedCode\Modules::is_code_enabled() ) {
		return;
	}

	if ( ! forwp_advanced_code_page_has_code_blocks() ) {
		return;
	}

	wp_enqueue_script(
		'forwp-advanced-code-highlight',
		FORWP_ADVANCED_CODE_URL . 'assets/highlight.min.js',
		array(),
		'11.11.1',
		true
	);

	wp_enqueue_script(
		'forwp-advanced-code-frontend',
		FORWP_ADVANCED_CODE_URL . 'assets/frontend.js',
		array( 'forwp-advanced-code-highlight' ),
		FORWP_ADVANCED_CODE_VERSION,
		true
	);

	wp_enqueue_style(
		'forwp-advanced-code-frontend',
		FORWP_ADVANCED_CODE_URL . 'assets/frontend.css',
		array(),
		FORWP_ADVANCED_CODE_VERSION
	);

	$theme = get_option( 'forwp_advanced_code_theme', 'light' );
	$theme_file = 'highlight-default.min.css';

	if ( in_array( $theme, array( 'dark', 'terminal' ), true ) ) {
		$theme_file = 'highlight-dark.min.css';
	}

	wp_enqueue_style(
		'forwp-advanced-code-highlight-theme',
		FORWP_ADVANCED_CODE_URL . 'assets/' . $theme_file,
		array( 'forwp-advanced-code-frontend' ),
		'11.11.1'
	);
}

/**
 * Whether this view contains core/code or forwp/advanced-code blocks.
 *
 * Block themes keep those blocks in the template, not in post content.
 */
function forwp_advanced_code_page_has_code_blocks(): bool {
	$template = (string) ( $GLOBALS['_wp_current_template_content'] ?? '' );
	if ( forwp_advanced_code_content_has_code_block( $template ) ) {
		return true;
	}

	if ( ! is_singular() ) {
		return false;
	}

	$post = get_post();
	if ( ! $post instanceof WP_Post ) {
		return false;
	}

	return forwp_advanced_code_content_has_code_block( $post->post_content );
}

/**
 * Whether block markup contains a code block.
 */
function forwp_advanced_code_content_has_code_block( string $content ): bool {
	if ( '' === $content || ! has_blocks( $content ) ) {
		return false;
	}

	return has_block( 'core/code', $content ) || has_block( 'forwp/advanced-code', $content );
}
