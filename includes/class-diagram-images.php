<?php
/**
 * Static PNG images of Mermaid diagrams: direct URL + text description
 * for pages, API consumers (AI agents) and Markdown cross-posting.
 *
 * @package ForWP\AdvancedCode
 */

namespace ForWP\AdvancedCode;

defined( 'ABSPATH' ) || exit;

/**
 * One place that knows which PNG belongs to which diagram.
 */
class Diagram_Images {

	/** Attachment meta: hash of the Mermaid source the PNG was rendered from. */
	public const META_HASH = '_forwp_ac_diagram_code_hash';

	/** Attachment meta: brand mark the PNG was drawn with (Diagram_Settings::watermark() key). */
	public const META_BRAND = '_forwp_ac_diagram_brand';

	public const STATUS_READY   = 'ready';
	public const STATUS_MISSING = 'missing';
	public const STATUS_STALE   = 'stale';

	/**
	 * @return void
	 */
	public static function init(): void {
		add_filter( 'forwp_social_article_body', array( self::class, 'filter_article_body' ), 10, 3 );
		add_action( 'rest_api_init', array( self::class, 'register_rest_field' ) );
		add_filter( 'wp_insert_post_data', array( self::class, 'keep_png_on_update' ), 20, 2 );
		add_filter( 'wpseo_sitemap_urlimages', array( self::class, 'add_sitemap_images' ), 10, 2 );
	}

	/**
	 * Whether a visitor may get the diagrams of a post (REST, GraphQL, sitemap).
	 *
	 * @param int      $post_id Post id.
	 * @param int|null $user_id User id, 0 = guest, null = current user.
	 */
	public static function is_viewable( int $post_id, ?int $user_id = null ): bool {
		$user_id = $user_id ?? get_current_user_id();
		$post = get_post( $post_id );
		if ( ! $post instanceof \WP_Post ) {
			return false;
		}
		if ( $user_id > 0 && user_can( $user_id, 'edit_post', $post_id ) ) {
			return true;
		}

		/**
		 * Lets a membership / LMS plugin close the diagrams together with the content.
		 *
		 * @param bool $viewable Default: public post without a password.
		 * @param int  $post_id  Post id.
		 * @param int  $user_id  User id (0 = guest).
		 */
		return (bool) apply_filters( 'forwp_ac_diagrams_viewable', is_post_publicly_viewable( $post ) && ! post_password_required( $post ), $post_id, $user_id );
	}

	/**
	 * Yoast reads images from post_content; a diagram block has none there.
	 *
	 * @param mixed $images  List of array{src: string}.
	 * @param mixed $post_id Post id.
	 * @return mixed
	 */
	public static function add_sitemap_images( $images, $post_id = 0 ) {
		$post_id = absint( $post_id );
		if ( ! is_array( $images ) || ! Modules::is_diagrams_enabled() || ! self::is_viewable( $post_id, 0 ) ) {
			return $images;
		}
		$known = wp_list_pluck( $images, 'src' );
		foreach ( self::collect( (string) get_post_field( 'post_content', $post_id ), $post_id ) as $item ) {
			if ( '' !== $item['pngUrl'] && ! in_array( $item['pngUrl'], $known, true ) ) {
				$images[] = array( 'src' => $item['pngUrl'] );
				$known[]  = $item['pngUrl'];
			}
		}
		return $images;
	}

	/** Mermaid comment with a text about the diagram: “%% caption: …”. */
	private const META_LINE = '/^\s*%%\s*(title|caption|description)\s*:\s*(.+?)\s*$/i';

	/**
	 * Title, caption and description written in the Mermaid source (Markdown authors have no block fields).
	 *
	 * @param string $code Mermaid source.
	 * @return array{title: string, caption: string, description: string}
	 */
	public static function source_texts( string $code ): array {
		$out = array(
			'title'       => '',
			'caption'     => '',
			'description' => '',
		);
		foreach ( preg_split( '/\R/', $code ) ?: array() as $line ) {
			if ( preg_match( self::META_LINE, $line, $m ) ) {
				$out[ strtolower( $m[1] ) ] = $m[2];
			}
		}

		return $out;
	}

	/**
	 * An import writes the post again without pngId: take back the PNG rendered for the same source in this post.
	 *
	 * @param array<string, mixed> $data    Slashed post data.
	 * @param array<string, mixed> $postarr Raw post array.
	 * @return array<string, mixed>
	 */
	public static function keep_png_on_update( $data, $postarr ) {
		$post_id = absint( $postarr['ID'] ?? 0 );
		$content = wp_unslash( (string) ( $data['post_content'] ?? '' ) );
		if ( $post_id <= 0 || false === strpos( $content, 'wp:forwp/diagram' ) || 'revision' === ( $data['post_type'] ?? '' ) ) {
			return $data;
		}

		$known = array();
		foreach ( get_posts(
			array(
				'post_type'   => 'attachment',
				'post_status' => 'inherit',
				'post_parent' => $post_id,
				'numberposts' => 200,
				'orderby'     => 'ID',
				'order'       => 'ASC',
				'fields'      => 'ids',
				'meta_key'    => self::META_HASH, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
			)
		) as $png_id ) {
			$known[ (string) get_post_meta( $png_id, self::META_HASH, true ) ] = (int) $png_id;
		}
		if ( empty( $known ) ) {
			return $data;
		}

		$changed = false;
		$walk    = static function ( array $blocks ) use ( &$walk, $known, &$changed ): array {
			foreach ( $blocks as $i => $block ) {
				if ( 'forwp/diagram' === ( $block['blockName'] ?? '' ) && empty( $block['attrs']['pngId'] ) ) {
					$png_id = $known[ self::hash( (string) ( $block['attrs']['code'] ?? '' ) ) ] ?? 0;
					if ( $png_id > 0 ) {
						$blocks[ $i ]['attrs']['pngId'] = $png_id;
						$changed                        = true;
					}
				}
				if ( ! empty( $block['innerBlocks'] ) ) {
					$blocks[ $i ]['innerBlocks'] = $walk( $block['innerBlocks'] );
				}
			}
			return $blocks;
		};
		$blocks = $walk( parse_blocks( $content ) );
		if ( $changed ) {
			$data['post_content'] = wp_slash( serialize_blocks( $blocks ) );
		}

		return $data;
	}

	/**
	 * Same source, same hash — whatever the line endings or trailing spaces.
	 */
	public static function normalize_code( string $code ): string {
		$code  = str_replace( array( "\r\n", "\r" ), "\n", $code );
		$lines = array_map( 'rtrim', explode( "\n", $code ) );
		// Texts about the diagram don't change the picture.
		$lines = preg_grep( self::META_LINE, $lines, PREG_GREP_INVERT );

		return trim( implode( "\n", $lines ) );
	}

	public static function hash( string $code ): string {
		return md5( self::normalize_code( $code ) );
	}

	/**
	 * @param int    $png_id Attachment id.
	 * @param string $hash   Hash of the block's current code.
	 */
	public static function status( int $png_id, string $hash ): string {
		if ( $png_id <= 0 || ! wp_attachment_is_image( $png_id ) ) {
			return self::STATUS_MISSING;
		}

		$stored = (string) get_post_meta( $png_id, self::META_HASH, true );
		// PNGs saved before the hash existed are trusted: the editor re-saves them on change.
		if ( '' !== $stored && '' !== $hash && $stored !== $hash ) {
			return self::STATUS_STALE;
		}
		// Brand mark switched on or the logo changed. Switched off: old PNGs stay.
		$brand = Diagram_Settings::watermark()['key'] ?? '';
		if ( '' !== $brand && (string) get_post_meta( $png_id, self::META_BRAND, true ) !== $brand ) {
			return self::STATUS_STALE;
		}

		return self::STATUS_READY;
	}

	/**
	 * @param int $png_id Attachment id.
	 * @return array{url: string, width: int, height: int, mime: string}
	 */
	public static function image_data( int $png_id ): array {
		$out = array(
			'url'    => '',
			'width'  => 0,
			'height' => 0,
			'mime'   => '',
		);
		if ( $png_id <= 0 ) {
			return $out;
		}

		$url = wp_get_attachment_url( $png_id );
		if ( ! is_string( $url ) || '' === $url ) {
			return $out;
		}

		$meta          = wp_get_attachment_metadata( $png_id );
		$out['url']    = $url;
		$out['width']  = is_array( $meta ) ? (int) ( $meta['width'] ?? 0 ) : 0;
		$out['height'] = is_array( $meta ) ? (int) ( $meta['height'] ?? 0 ) : 0;
		$out['mime']   = (string) get_post_mime_type( $png_id );

		return $out;
	}

	/**
	 * Text for alt / Markdown: description, else caption, else title.
	 *
	 * @param array<string, mixed> $item Diagram item from collect().
	 */
	public static function alt_text( array $item ): string {
		foreach ( array( 'description', 'caption', 'title' ) as $key ) {
			$value = trim( (string) ( $item[ $key ] ?? '' ) );
			if ( '' !== $value ) {
				return $value;
			}
		}

		return __( 'Diagram', '4wp-advanced-code' );
	}

	/**
	 * Every diagram block of a post, in document order.
	 * Title / description fall back to the text around the diagram:
	 * block field → heading above / paragraph before or after → post title / Mermaid nodes.
	 *
	 * @param string $content Post content.
	 * @param int    $post_id Post id (for the post-title fallback).
	 * @return list<array<string, mixed>>
	 */
	public static function collect( string $content, int $post_id = 0 ): array {
		if ( false === strpos( $content, 'wp:forwp/diagram' ) && false === strpos( $content, 'wp:4wp/diagram' ) ) {
			return array();
		}

		static $cache = array();
		$key = $post_id . ':' . md5( $content );
		if ( isset( $cache[ $key ] ) ) {
			return $cache[ $key ];
		}

		$seq        = self::sequence( parse_blocks( $content ) );
		$post_title = $post_id > 0 ? trim( wp_strip_all_tags( get_the_title( $post_id ) ) ) : '';
		$out        = array();
		$heading    = '';
		$under      = 0;

		foreach ( $seq as $i => $entry ) {
			if ( 'heading' === $entry['type'] ) {
				$heading = $entry['text'];
				$under   = 0;
				continue;
			}
			if ( 'diagram' !== $entry['type'] ) {
				continue;
			}
			++$under;

			$attrs  = $entry['attrs'];
			$code   = (string) ( $attrs['code'] ?? '' );
			$png_id = isset( $attrs['pngId'] ) ? absint( $attrs['pngId'] ) : 0;
			$hash   = self::hash( $code );
			$image  = self::image_data( $png_id );
			$status = self::status( $png_id, $hash );

			$texts = self::source_texts( $code );
			$title = trim( (string) ( $attrs['title'] ?? '' ) );
			$title = '' !== $title ? $title : $texts['title'];
			if ( '' === $title ) {
				$title = self::context_title( $heading, $post_title ) . ( '' !== $heading && $under > 1 ? ' (' . $under . ')' : '' );
			}

			$description = trim( (string) ( $attrs['description'] ?? '' ) );
			$description = '' !== $description ? $description : $texts['description'];
			if ( '' === $description ) {
				$prev        = $seq[ $i - 1 ] ?? null;
				$next        = $seq[ $i + 1 ] ?? null;
				$description = is_array( $prev ) && 'text' === $prev['type'] ? $prev['text']
					: ( is_array( $next ) && 'text' === $next['type'] ? $next['text'] : self::describe_code( $code ) );
				// “…in this order:” announces the picture: finish the sentence with what is in it.
				$description = preg_match( '/:$/u', $description )
					? self::shorten( rtrim( $description, ': ' ), 160 ) . '. ' . self::describe_code( $code )
					: self::shorten( $description );
			}

			$item        = array(
				'index'       => count( $out ),
				'code'        => $code,
				'svg'         => (string) ( $attrs['svg'] ?? '' ),
				'hash'        => $hash,
				'theme'       => (string) ( $attrs['theme'] ?? 'auto' ),
				'title'       => $title,
				'description' => $description,
				'caption'     => trim( (string) ( $attrs['caption'] ?? '' ) ) ?: $texts['caption'],
				'pngId'       => self::STATUS_MISSING === $status ? 0 : $png_id,
				'pngUrl'      => self::STATUS_MISSING === $status ? '' : $image['url'],
				'width'       => $image['width'],
				'height'      => $image['height'],
				'mime'        => $image['mime'],
				'status'      => $status,
			);
			$item['alt'] = self::alt_text( $item );
			$out[]       = $item;
		}

		$cache[ $key ] = $out;
		return $out;
	}

	/**
	 * Title from the heading above. A heading that only says “Diagram” names nothing: the post title does.
	 */
	private static function context_title( string $heading, string $post_title ): string {
		if ( '' === $heading || '' === $post_title ) {
			return '' !== $heading ? $heading : $post_title;
		}
		$key = trim( mb_strtolower( $heading ), " \t:.!" );
		if ( in_array( $key, array( 'diagram', 'schema', 'scheme', 'схема', 'діаграма' ), true ) ) {
			return $post_title;
		}
		/**
		 * Headings that repeat from post to post: the post title is added in front.
		 *
		 * @param list<string> $headings Lowercase headings.
		 */
		$common = (array) apply_filters( 'forwp_ac_diagram_common_headings', array( 'key concepts', 'the idea in one picture', 'course path', 'overview', 'how it works' ) );
		return in_array( $key, $common, true ) ? $post_title . ' — ' . $heading : $heading;
	}

	/**
	 * The diagram of this post with this source (first match).
	 *
	 * @param int    $post_id Post id.
	 * @param string $code    Mermaid source.
	 * @return array<string, mixed>|null
	 */
	public static function find( int $post_id, string $code ): ?array {
		if ( $post_id <= 0 ) {
			return null;
		}
		$hash = self::hash( $code );
		foreach ( self::collect( (string) get_post_field( 'post_content', $post_id ), $post_id ) as $item ) {
			if ( $item['hash'] === $hash ) {
				return $item;
			}
		}
		return null;
	}

	/**
	 * Blocks flattened to headings, text and diagrams in reading order.
	 *
	 * @param array<int, array<string, mixed>> $blocks Parsed blocks.
	 * @return list<array{type: string, text: string, attrs: array<string, mixed>}>
	 */
	private static function sequence( array $blocks ): array {
		$out = array();
		foreach ( $blocks as $block ) {
			$name  = (string) ( $block['blockName'] ?? '' );
			$attrs = is_array( $block['attrs'] ?? null ) ? $block['attrs'] : array();
			if ( 'forwp/diagram' === $name || '4wp/diagram' === $name ) {
				$out[] = array( 'type' => 'diagram', 'text' => '', 'attrs' => $attrs );
				continue;
			}
			if ( 'core/heading' === $name || 'core/paragraph' === $name ) {
				$text = trim( preg_replace( '/\s+/u', ' ', html_entity_decode( wp_strip_all_tags( (string) ( $block['innerHTML'] ?? '' ) ), ENT_QUOTES | ENT_HTML5, 'UTF-8' ) ) );
				if ( '' !== $text ) {
					$out[] = array( 'type' => 'core/heading' === $name ? 'heading' : 'text', 'text' => $text, 'attrs' => array() );
				}
				continue;
			}
			if ( ! empty( $block['innerBlocks'] ) && is_array( $block['innerBlocks'] ) ) {
				$out = array_merge( $out, self::sequence( $block['innerBlocks'] ) );
			} elseif ( '' !== $name ) {
				// Code, table, image…: breaks “right before / after”.
				$out[] = array( 'type' => 'other', 'text' => '', 'attrs' => array() );
			}
		}
		return $out;
	}

	/**
	 * Up to ~160 characters, cut at a sentence or word.
	 */
	public static function shorten( string $text, int $max = 160 ): string {
		$text = trim( $text );
		if ( mb_strlen( $text ) <= $max ) {
			return $text;
		}
		$cut = mb_substr( $text, 0, $max );
		if ( preg_match( '/^(.{60,}[.!?])\s/u', $cut, $m ) ) {
			return $m[1];
		}
		$space = mb_strrpos( $cut, ' ' );
		return rtrim( false !== $space ? mb_substr( $cut, 0, $space ) : $cut, ' ,;:' ) . '…';
	}

	/**
	 * “Flowchart: Core, Theme, Plugins, …” from the Mermaid source.
	 */
	public static function describe_code( string $code ): string {
		$code  = self::normalize_code( $code );
		$first = strtolower( (string) strtok( $code, " \n" ) );
		$types = array(
			'flowchart'       => __( 'Flowchart', '4wp-advanced-code' ),
			'graph'           => __( 'Flowchart', '4wp-advanced-code' ),
			'sequencediagram' => __( 'Sequence diagram', '4wp-advanced-code' ),
			'classdiagram'    => __( 'Class diagram', '4wp-advanced-code' ),
			'statediagram'    => __( 'State diagram', '4wp-advanced-code' ),
			'statediagram-v2' => __( 'State diagram', '4wp-advanced-code' ),
			'erdiagram'       => __( 'Entity relationship diagram', '4wp-advanced-code' ),
			'gitgraph'        => __( 'Git graph', '4wp-advanced-code' ),
			'gantt'           => __( 'Gantt chart', '4wp-advanced-code' ),
			'pie'             => __( 'Pie chart', '4wp-advanced-code' ),
			'mindmap'         => __( 'Mind map', '4wp-advanced-code' ),
			'timeline'        => __( 'Timeline', '4wp-advanced-code' ),
		);
		$type = $types[ $first ] ?? __( 'Diagram', '4wp-advanced-code' );

		$labels = array();
		if ( 'sequencediagram' === $first && preg_match_all( '/^\s*(?:participant|actor)\s+(\S+)(?:\s+as\s+(.+))?$/mi', $code, $m, PREG_SET_ORDER ) ) {
			foreach ( $m as $row ) {
				$labels[] = ! empty( $row[2] ) ? $row[2] : $row[1];
			}
		} elseif ( 'sequencediagram' === $first && preg_match_all( '/^\s*([^\s:>-][^:>\n]*?)\s*-{1,2}[>x)]{1,2}[+-]?\s*([^:\n]+?)\s*:/m', $code, $m ) ) {
			$labels = array_merge( $m[1], $m[2] );
		} elseif ( 'erdiagram' === $first && preg_match_all( '/^\s*([A-Za-z][\w-]*)\s+[|}o][|o{]?--[|o{]{0,2}\s+([A-Za-z][\w-]*)/m', $code, $m ) ) {
			$labels = array_merge( $m[1], $m[2] );
		} elseif ( 0 === strpos( $first, 'statediagram' ) && preg_match_all( '/^\s*(\S+)\s*-->\s*([^\s:]+)/m', $code, $m, PREG_SET_ORDER ) ) {
			// States in the order of the transitions; "[*]" is only the start / end mark.
			foreach ( $m as $row ) {
				array_push( $labels, $row[1], $row[2] );
			}
			$labels = array_map(
				static function ( string $label ): string {
					return str_replace( '_', ' ', $label );
				},
				array_diff( $labels, array( '[*]' ) )
			);
		} elseif ( 'gitgraph' === rtrim( $first, ':' ) && preg_match_all( '/^\s*(?:branch\s+"?([^"\s]+)"?|commit\s.*?id:\s*"([^"]+)")/m', $code, $m, PREG_SET_ORDER ) ) {
			foreach ( $m as $row ) {
				$labels[] = '' !== $row[1] ? $row[1] : $row[2];
			}
		}
		if ( ! empty( $labels ) ) {
			$labels = array_values( array_unique( array_map( 'trim', $labels ) ) );
			return $type . ': ' . implode( ', ', array_slice( $labels, 0, 8 ) ) . ( count( $labels ) > 8 ? ', …' : '' );
		}
		// Quoted node labels first (may contain brackets): A["x (y)"].
		if ( preg_match_all( '/[\[\(\{]+\s*"([^"\n]+)"/u', $code, $m ) ) {
			$labels = $m[1];
		}
		// Unquoted: A[x], A(x), A{x}.
		if ( preg_match_all( '/\b[\w-]+\s*(?:\[\[|\[\(|\(\(|\[|\(|\{\{|\{)\s*([^"\]\)\}\n]+?)\s*(?:\]\]|\)\]|\)\)|\]|\)|\}\}|\})/u', $code, $m ) ) {
			$labels = array_merge( $labels, $m[1] );
		}
		if ( empty( $labels ) && preg_match_all( '/^\s*(?:participant|actor)\s+(\S+)(?:\s+as\s+(.+))?$/mi', $code, $m, PREG_SET_ORDER ) ) {
			foreach ( $m as $row ) {
				$labels[] = ! empty( $row[2] ) ? $row[2] : $row[1];
			}
		}
		if ( empty( $labels ) && preg_match_all( '/^\s*([A-Za-z][\w-]*)\s*\{\s*$/m', $code, $m ) ) {
			$labels = $m[1];
		}
		if ( empty( $labels ) && preg_match_all( '/^\s*(?:\[\*\]\s*-->\s*)?([A-Za-z][\w]*)\s*-->/m', $code, $m ) ) {
			$labels = $m[1];
		}
		$labels = array_filter(
			$labels,
			static function ( $label ) {
				return (bool) preg_match( '/[\p{L}\p{N}]/u', (string) $label );
			}
		);

		$labels = array_values( array_unique( array_filter( array_map(
			static function ( $label ) {
				return trim( preg_replace( '/\s+/u', ' ', str_ireplace( array( '<br/>', '<br>', '<br />' ), ' ', (string) $label ) ) );
			},
			$labels
		) ) ) );

		if ( empty( $labels ) ) {
			return $type;
		}
		$more = count( $labels ) > 8 ? ', …' : '';
		return $type . ': ' . implode( ', ', array_slice( $labels, 0, 8 ) ) . $more;
	}

	/**
	 * Image file name: post title + diagram title.
	 */
	public static function file_name( int $post_id, string $title ): string {
		$parts = array();
		if ( $post_id > 0 ) {
			$parts[] = self::slug( get_the_title( $post_id ) );
		}
		$slug = self::slug( $title );
		if ( '' !== $slug && ! empty( $parts[0] ) && 0 === strpos( $slug, $parts[0] ) ) {
			$parts = array( $slug ); // The title already starts with the post title.
		} elseif ( '' !== $slug ) {
			$parts[] = $slug;
		}
		$name = rtrim( mb_substr( implode( '-', array_filter( $parts ) ), 0, 90 ), '-' );
		if ( '' === $name ) {
			$name = 'diagram';
		} elseif ( ! preg_match( '/(^|-)diagram$/', $name ) ) {
			$name .= '-diagram';
		}
		return sanitize_file_name( $name . '.png' );
	}

	/**
	 * Latin slug; Cyrillic is transliterated (sanitize_title would percent-encode it).
	 */
	private static function slug( string $text ): string {
		$map  = array(
			'а' => 'a', 'б' => 'b', 'в' => 'v', 'г' => 'h', 'ґ' => 'g', 'д' => 'd', 'е' => 'e', 'є' => 'ie', 'ж' => 'zh', 'з' => 'z',
			'и' => 'y', 'і' => 'i', 'ї' => 'i', 'й' => 'i', 'к' => 'k', 'л' => 'l', 'м' => 'm', 'н' => 'n', 'о' => 'o', 'п' => 'p',
			'р' => 'r', 'с' => 's', 'т' => 't', 'у' => 'u', 'ф' => 'f', 'х' => 'kh', 'ц' => 'ts', 'ч' => 'ch', 'ш' => 'sh', 'щ' => 'shch',
			'ь' => '', 'ю' => 'iu', 'я' => 'ia', 'ё' => 'e', 'ы' => 'y', 'э' => 'e', 'ъ' => '', '’' => '', "'" => '',
		);
		$text = strtr( mb_strtolower( wp_strip_all_tags( $text ) ), $map );
		$slug = sanitize_title( remove_accents( $text ) );
		// Anything still encoded (other scripts) is dropped rather than kept as %xx.
		return trim( (string) preg_replace( '/-+/', '-', (string) preg_replace( '/%[0-9a-f]{2}/i', '', $slug ) ), '-' );
	}

	/**
	 * Public shape of a diagram (no SVG markup, no internal ids).
	 *
	 * @param array<string, mixed> $item Item from collect().
	 * @return array<string, mixed>
	 */
	public static function public_item( array $item ): array {
		return array(
			'index'       => (int) $item['index'],
			'title'       => (string) $item['title'],
			'description' => (string) $item['description'],
			'caption'     => (string) $item['caption'],
			'alt'         => (string) $item['alt'],
			'pngUrl'      => (string) $item['pngUrl'],
			'width'       => (int) $item['width'],
			'height'      => (int) $item['height'],
			'mime'        => (string) $item['mime'],
			'status'      => (string) $item['status'],
			'code'        => (string) $item['code'],
		);
	}

	/**
	 * forwp_diagrams on /wp/v2/{posts,pages,…}: what an agent needs to show the image.
	 *
	 * @return void
	 */
	public static function register_rest_field(): void {
		if ( ! Modules::is_diagrams_enabled() ) {
			return;
		}

		/**
		 * Post types whose REST response carries forwp_diagrams.
		 *
		 * @param list<string> $types Post types.
		 */
		$types = (array) apply_filters(
			'forwp_ac_diagram_rest_post_types',
			array_values(
				array_diff(
					get_post_types(
						array(
							'public'       => true,
							'show_in_rest' => true,
						)
					),
					array( 'attachment' )
				)
			)
		);

		register_rest_field(
			$types,
			'forwp_diagrams',
			array(
				'get_callback' => static function ( array $post ): array {
					$id      = (int) ( $post['id'] ?? 0 );
					if ( ! self::is_viewable( $id ) ) {
						return array();
					}
					$content = (string) get_post_field( 'post_content', $id );
					return array_map( array( self::class, 'public_item' ), self::collect( $content, $id ) );
				},
				'schema'       => array(
					'description' => __( 'Mermaid diagrams with their static PNG image and text description.', '4wp-advanced-code' ),
					'type'        => 'array',
					'context'     => array( 'view', 'edit' ),
					'readonly'    => true,
				),
			)
		);
	}

	/**
	 * Mermaid fences (```mermaid, or an untagged fence that looks like Mermaid) in Markdown.
	 *
	 * @return string Regex.
	 */
	private static function fence_pattern(): string {
		return '/^(?P<indent>[ \t]{0,3})(?P<fence>`{3,}|~{3,})[ \t]*(?P<lang>[A-Za-z0-9_-]*)[^\n]*\n(?P<code>.*?)\n[ \t]{0,3}(?P=fence)[ \t]*$/ms';
	}

	/**
	 * Replace Mermaid fences with the static PNG from this server.
	 *
	 * @param string $markdown Markdown body.
	 * @param int    $post_id  Post whose diagram blocks hold the PNGs.
	 * @return string|\WP_Error WP_Error when a fence has no ready PNG.
	 */
	public static function replace_fences( string $markdown, int $post_id ) {
		if ( ! preg_match_all( self::fence_pattern(), $markdown, $found ) ) {
			return $markdown;
		}

		$by_hash = array();
		foreach ( self::collect( (string) get_post_field( 'post_content', $post_id ), $post_id ) as $item ) {
			if ( self::STATUS_READY === $item['status'] && ! isset( $by_hash[ $item['hash'] ] ) ) {
				$by_hash[ $item['hash'] ] = $item;
			}
		}

		$missing = array();
		$result  = (string) preg_replace_callback(
			self::fence_pattern(),
			static function ( array $m ) use ( $by_hash, &$missing ): string {
				$lang = strtolower( $m['lang'] );
				if ( 'mermaid' !== $lang && ( '' !== $lang || ! Drive_Capabilities::looks_like_mermaid( $m['code'] ) ) ) {
					return $m[0];
				}

				$hash = self::hash( $m['code'] );
				if ( ! isset( $by_hash[ $hash ] ) ) {
					$first     = strtok( self::normalize_code( $m['code'] ), "\n" );
					$missing[] = is_string( $first ) ? $first : '';
					return $m[0];
				}

				$item = $by_hash[ $hash ];
				$alt  = str_replace( array( '[', ']', "\n" ), array( '(', ')', ' ' ), (string) $item['alt'] );
				$line = $m['indent'] . '![' . $alt . '](' . esc_url_raw( (string) $item['pngUrl'] ) . ')';
				if ( '' !== $item['caption'] && $item['caption'] !== $item['alt'] ) {
					$line .= "\n\n" . $m['indent'] . '*' . str_replace( "\n", ' ', (string) $item['caption'] ) . '*';
				}

				return $line;
			},
			$markdown
		);

		if ( ! empty( $missing ) ) {
			return new \WP_Error(
				'forwp_ac_diagram_png_missing',
				sprintf(
					/* translators: 1: number of diagrams, 2: first line of the first one. */
					__( '%1$d Mermaid diagram(s) in this text have no PNG image on the server yet (first: “%2$s”). Open the post in the editor, or use 4WP Adv. Code → Diagrams → Generate missing PNGs, then try again.', '4wp-advanced-code' ),
					count( $missing ),
					$missing[0]
				),
				array(
					'status'   => 409,
					'diagrams' => $missing,
				)
			);
		}

		return $result;
	}

	/**
	 * 4WP Social: Markdown article body for cross-posting.
	 *
	 * @param string|\WP_Error $body     Article body.
	 * @param int              $post_id  Post id.
	 * @param string           $platform Platform key (unused).
	 * @return string|\WP_Error
	 */
	public static function filter_article_body( $body, $post_id = 0, $platform = '' ) {
		unset( $platform );
		if ( ! is_string( $body ) || ! Modules::is_diagrams_enabled() ) {
			return $body;
		}

		return self::replace_fences( $body, (int) $post_id );
	}

	/**
	 * Diagrams that still need a PNG, across the site.
	 *
	 * @return list<array<string, mixed>>
	 */
	public static function find_missing(): array {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery
		$ids = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT ID FROM {$wpdb->posts}
				WHERE post_content LIKE %s
				AND post_type NOT IN ('revision', 'attachment')
				AND post_status NOT IN ('trash', 'auto-draft', 'inherit')
				ORDER BY ID DESC LIMIT 500",
				'%' . $wpdb->esc_like( 'wp:forwp/diagram' ) . '%'
			)
		);

		$out = array();
		foreach ( array_map( 'intval', (array) $ids ) as $post_id ) {
			if ( ! current_user_can( 'edit_post', $post_id ) ) {
				continue;
			}
			foreach ( self::collect( (string) get_post_field( 'post_content', $post_id ), $post_id ) as $item ) {
				if ( self::STATUS_READY === $item['status'] || '' === trim( $item['code'] ) ) {
					continue;
				}
				$out[] = array(
					'postId'      => $post_id,
					'postTitle'   => get_the_title( $post_id ),
					'index'       => $item['index'],
					'hash'        => $item['hash'],
					'code'        => $item['code'],
					'theme'       => $item['theme'],
					'title'       => $item['title'],
					'description' => $item['description'],
					'pngId'       => $item['pngId'],
					'status'      => $item['status'],
				);
			}
		}

		return $out;
	}

	/**
	 * Point every diagram block of a post with this source at the new PNG.
	 *
	 * @param int    $post_id Post id.
	 * @param string $hash    Source hash.
	 * @param int    $png_id  Attachment id.
	 * @return int|\WP_Error Number of blocks updated.
	 */
	public static function attach( int $post_id, string $hash, int $png_id ) {
		$post = get_post( $post_id );
		if ( ! $post instanceof \WP_Post || ! wp_attachment_is_image( $png_id ) ) {
			return new \WP_Error( 'forwp_ac_diagram_attach_invalid', __( 'Post or image not found.', '4wp-advanced-code' ), array( 'status' => 404 ) );
		}

		$updated = 0;
		$walk    = static function ( array $blocks ) use ( &$walk, $hash, $png_id, &$updated ): array {
			foreach ( $blocks as $i => $block ) {
				$name = $block['blockName'] ?? '';
				if ( ( 'forwp/diagram' === $name || '4wp/diagram' === $name ) && self::hash( (string) ( $block['attrs']['code'] ?? '' ) ) === $hash ) {
					$blocks[ $i ]['attrs']['pngId'] = $png_id;
					++$updated;
				}
				if ( ! empty( $block['innerBlocks'] ) && is_array( $block['innerBlocks'] ) ) {
					$blocks[ $i ]['innerBlocks'] = $walk( $block['innerBlocks'] );
				}
			}
			return $blocks;
		};
		$blocks = $walk( parse_blocks( $post->post_content ) );

		if ( 0 === $updated ) {
			return new \WP_Error( 'forwp_ac_diagram_attach_changed', __( 'The diagram changed since the list was loaded. Reload and try again.', '4wp-advanced-code' ), array( 'status' => 409 ) );
		}

		$saved = wp_update_post(
			wp_slash(
				array(
					'ID'           => $post_id,
					'post_content' => serialize_blocks( $blocks ),
				)
			),
			true
		);

		return is_wp_error( $saved ) ? $saved : $updated;
	}
}
