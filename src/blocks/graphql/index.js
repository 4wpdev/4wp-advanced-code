/**
 * GraphQL Terminal block — editor registration.
 */

import { registerBlockType } from '@wordpress/blocks';
import { InspectorControls, useBlockProps } from '@wordpress/block-editor';
import { PanelBody, SelectControl, ToggleControl } from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import metadata from './block.json';
import './style.scss';
import './editor.scss';

function profiles() {
	const list = window.forwpAdvancedCodeGraphql?.profiles;
	return Array.isArray( list ) ? list : [];
}

function Edit( { attributes, setAttributes } ) {
	const { profile, showDocs } = attributes;
	const list = profiles();
	const current = list.find( ( item ) => item.slug === profile );
	const blockProps = useBlockProps( { className: 'forwp-ac-gql-editor' } );

	return (
		<>
			<InspectorControls>
				<PanelBody title={ __( 'GraphQL Terminal', '4wp-advanced-code' ) }>
					<SelectControl
						label={ __( 'Profile', '4wp-advanced-code' ) }
						value={ profile }
						options={
							list.length
								? list.map( ( item ) => ( {
									value: item.slug,
									label: item.steps
										? `${ item.title } (${ item.steps } steps)`
										: item.title,
								} ) )
								: [ { value: profile, label: profile } ]
						}
						onChange={ ( value ) => setAttributes( { profile: value } ) }
						help={ __( 'Profiles live in assets/data/graphql/profiles/ or come from the forwp_ac_graphql_profile_data filter.', '4wp-advanced-code' ) }
						__nextHasNoMarginBottom
					/>
					<ToggleControl
						label={ __( 'Open Docs on load', '4wp-advanced-code' ) }
						checked={ !! showDocs }
						onChange={ ( value ) => setAttributes( { showDocs: value } ) }
						__nextHasNoMarginBottom
					/>
				</PanelBody>
			</InspectorControls>
			<div { ...blockProps }>
				<div className="forwp-ac-gql-editor__shell">
					<div className="forwp-ac-gql-editor__titlebar">
						<span className="forwp-ac-gql__dot forwp-ac-gql__dot--red" />
						<span className="forwp-ac-gql__dot forwp-ac-gql__dot--yellow" />
						<span className="forwp-ac-gql__dot forwp-ac-gql__dot--green" />
						<span>{ ( current?.title || profile ) + ' — POST /graphql' }</span>
					</div>
					<div className="forwp-ac-gql-editor__body">
						<strong>{ __( '4WP GraphQL Terminal', '4wp-advanced-code' ) }</strong>
						{ current?.description && <p>{ current.description }</p> }
						<p className="forwp-ac-gql-editor__muted">
							{ current?.steps
								? sprintf(
									/* translators: %d: number of steps */
									__( 'Challenge · %d steps. Interactive on the frontend.', '4wp-advanced-code' ),
									current.steps
								)
								: __( 'Playground. Interactive on the frontend.', '4wp-advanced-code' ) }
						</p>
					</div>
				</div>
			</div>
		</>
	);
}

registerBlockType( metadata.name, {
	edit: Edit,
	save: () => null,
} );
