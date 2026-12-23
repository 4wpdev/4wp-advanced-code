/**
 * SQL Terminal block — editor registration.
 */

import { registerBlockType } from '@wordpress/blocks';
import { InspectorControls, useBlockProps } from '@wordpress/block-editor';
import { PanelBody, SelectControl, ToggleControl } from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import metadata from './block.json';
import './style.scss';
import './editor.scss';

function profiles() {
	const list = window.forwpAdvancedCodeSql?.profiles;
	return Array.isArray( list ) ? list : [];
}

function Edit( { attributes, setAttributes } ) {
	const { profile, showTables } = attributes;
	const list = profiles();
	const current = list.find( ( item ) => item.slug === profile );
	const blockProps = useBlockProps( { className: 'forwp-ac-gql-editor forwp-ac-sql' } );

	return (
		<>
			<InspectorControls>
				<PanelBody title={ __( 'SQL Terminal', '4wp-advanced-code' ) }>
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
						help={ __( 'Profiles live in assets/data/sql/profiles/ or come from the forwp_ac_sql_profile_data filter.', '4wp-advanced-code' ) }
						__nextHasNoMarginBottom
					/>
					<ToggleControl
						label={ __( 'Open the table list on load', '4wp-advanced-code' ) }
						checked={ !! showTables }
						onChange={ ( value ) => setAttributes( { showTables: value } ) }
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
						<span>{ 'mysql> ' + ( current?.title || profile ) }</span>
					</div>
					<div className="forwp-ac-gql-editor__body">
						<strong>{ __( '4WP SQL Terminal', '4wp-advanced-code' ) }</strong>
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
