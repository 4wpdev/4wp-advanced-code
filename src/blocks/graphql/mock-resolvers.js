/**
 * In-browser resolvers for the WPGraphQL training schema.
 *
 * Shapes follow WPGraphQL: global IDs (base64 "post:101"), connections with
 * nodes / edges / pageInfo, idType lookups, null `email` and `viewer` for public
 * requests, auth-gated mutations. Mutations change a per-tab copy of the data.
 */

import { GraphQLError, getNamedType } from 'graphql';

const DEFAULT_FIRST = 10;
const MAX_FIRST = 100;

const KIND = {
	Post: 'post',
	Page: 'post',
	MediaItem: 'post',
	User: 'user',
	Category: 'term',
	Tag: 'term',
};

function b64( value ) {
	try {
		return window.btoa( unescape( encodeURIComponent( value ) ) );
	} catch ( e ) {
		return value;
	}
}

function unb64( value ) {
	try {
		return decodeURIComponent( escape( window.atob( String( value ) ) ) );
	} catch ( e ) {
		return '';
	}
}

export function globalId( item ) {
	return b64( `${ KIND[ item.__typename ] || 'post' }:${ item.databaseId }` );
}

function clone( value ) {
	return JSON.parse( JSON.stringify( value ) );
}

function tag( list, typename ) {
	return ( Array.isArray( list ) ? list : [] ).map( ( item ) => ( {
		...item,
		__typename: typename,
	} ) );
}

/**
 * @param {Object} data Sample data from {schema}.json.
 */
export function createStore( data ) {
	const raw = clone( data || {} );
	return {
		site: String( raw.site || 'https://example.com' ).replace( /\/$/, '' ),
		generalSettings: raw.generalSettings || {},
		viewerId: raw.viewerId || 1,
		users: tag( raw.users, 'User' ),
		categories: tag( raw.categories, 'Category' ),
		tags: tag( raw.tags, 'Tag' ),
		mediaItems: tag( raw.mediaItems, 'MediaItem' ),
		posts: tag( raw.posts, 'Post' ),
		pages: tag( raw.pages, 'Page' ),
	};
}

function uriOf( item ) {
	switch ( item.__typename ) {
		case 'User':
			return `/author/${ item.slug }/`;
		case 'Category':
			return `/category/${ item.slug }/`;
		case 'Tag':
			return `/tag/${ item.slug }/`;
		default:
			return `/${ item.slug }/`;
	}
}

function normalizeUri( value ) {
	const path = String( value || '' ).replace( /^https?:\/\/[^/]+/, '' );
	return `/${ path.replace( /^\/+|\/+$/g, '' ) }/`.replace( /^\/\/$/, '/' );
}

function uploadUrl( store, item, size ) {
	const file = String( item.file || `${ item.slug }.jpg` );
	const base = `${ store.site }/wp-content/uploads/`;
	const dims = { THUMBNAIL: '150x150', MEDIUM: '300x200', LARGE: '1024x683' }[ size ];
	if ( ! dims ) {
		return base + file;
	}
	return base + file.replace( /(\.[a-z0-9]+)$/i, `-${ dims }$1` );
}

function visible( item, ctx ) {
	return ctx.auth || item.status === 'publish';
}

function byId( list, id ) {
	return list.find( ( item ) => item.databaseId === Number( id ) ) || null;
}

function allNodes( store ) {
	return [
		...store.posts,
		...store.pages,
		...store.mediaItems,
		...store.users,
		...store.categories,
		...store.tags,
	];
}

function findByGlobalId( store, id ) {
	const decoded = unb64( id );
	const match = decoded.match( /^(post|user|term):(\d+)$/ );
	if ( ! match ) {
		return null;
	}
	return (
		allNodes( store ).find(
			( item ) =>
				KIND[ item.__typename ] === match[ 1 ] &&
				item.databaseId === Number( match[ 2 ] )
		) || null
	);
}

/**
 * Single-object lookup by idType, like WPGraphQL's post( id, idType ).
 *
 * @param {Object[]} list    Collection.
 * @param {string}   id      Raw id argument.
 * @param {string}   idType  Enum value (default ID).
 * @param {Object}   store   Store.
 */
function lookup( list, id, idType, store ) {
	switch ( idType || 'ID' ) {
		case 'DATABASE_ID':
			return byId( list, id );
		case 'SLUG':
			return list.find( ( item ) => item.slug === String( id ) ) || null;
		case 'NAME':
			return list.find( ( item ) => item.name === String( id ) ) || null;
		case 'USERNAME':
			return list.find( ( item ) => item.username === String( id ) ) || null;
		case 'URI':
			return (
				list.find( ( item ) => uriOf( item ) === normalizeUri( id ) ) || null
			);
		case 'SOURCE_URL':
			return (
				list.find( ( item ) => uploadUrl( store, item ) === String( id ) ) ||
				null
			);
		default: {
			const hit = findByGlobalId( store, id );
			return hit && list.includes( hit ) ? hit : null;
		}
	}
}

function positiveInt( value, name ) {
	if ( value === undefined || value === null ) {
		return null;
	}
	if ( ! Number.isInteger( value ) || value < 0 ) {
		throw new GraphQLError( `${ name } must be a positive integer.` );
	}
	return Math.min( value, MAX_FIRST );
}

function cursorOf( item ) {
	return b64( `arrayconnection:${ item.databaseId }` );
}

function cursorIndex( list, cursor ) {
	const id = Number( unb64( cursor ).replace( 'arrayconnection:', '' ) );
	return list.findIndex( ( item ) => item.databaseId === id );
}

/**
 * Relay connection over an already filtered + ordered list.
 *
 * @param {Object[]} list Items.
 * @param {Object}   args first / last / after / before.
 */
export function connection( list, args = {} ) {
	const first = positiveInt( args.first, 'first' );
	const last = positiveInt( args.last, 'last' );
	if ( first !== null && last !== null ) {
		throw new GraphQLError( 'first and last cannot be used together. For forward pagination, use first & after. For backward pagination, use last & before.' );
	}

	let start = 0;
	let end = list.length;
	if ( args.after ) {
		const index = cursorIndex( list, args.after );
		start = index >= 0 ? index + 1 : 0;
	}
	if ( args.before ) {
		const index = cursorIndex( list, args.before );
		end = index >= 0 ? index : end;
	}

	const window_ = list.slice( start, end );
	let page;
	let hasNextPage;
	let hasPreviousPage;

	if ( last !== null ) {
		page = window_.slice( Math.max( 0, window_.length - last ) );
		hasPreviousPage = window_.length > last;
		hasNextPage = end < list.length;
	} else {
		const size = first === null ? DEFAULT_FIRST : first;
		page = window_.slice( 0, size );
		hasNextPage = window_.length > size;
		hasPreviousPage = start > 0;
	}

	return {
		nodes: page,
		edges: page.map( ( node ) => ( { cursor: cursorOf( node ), node } ) ),
		pageInfo: {
			hasNextPage,
			hasPreviousPage,
			startCursor: page.length ? cursorOf( page[ 0 ] ) : null,
			endCursor: page.length ? cursorOf( page[ page.length - 1 ] ) : null,
		},
	};
}

function orderPosts( list, orderby ) {
	const rules =
		Array.isArray( orderby ) && orderby.length
			? orderby.filter( Boolean )
			: [ { field: 'DATE', order: 'DESC' } ];
	const key = { DATE: 'date', MODIFIED: 'modified', TITLE: 'title', SLUG: 'slug' };
	return [ ...list ].sort( ( a, b ) => {
		for ( const rule of rules ) {
			const prop = key[ rule.field ] || 'date';
			const cmp = String( a[ prop ] || '' ).localeCompare( String( b[ prop ] || '' ) );
			if ( cmp !== 0 ) {
				return rule.order === 'ASC' ? cmp : -cmp;
			}
		}
		return 0;
	} );
}

function matchesSearch( item, search ) {
	if ( ! search ) {
		return true;
	}
	const needle = String( search ).toLowerCase();
	return [ item.title, item.content, item.name, item.description ]
		.filter( Boolean )
		.some( ( value ) => String( value ).toLowerCase().includes( needle ) );
}

function filterPosts( store, list, where = {}, ctx ) {
	const status = where.status ? String( where.status ).toLowerCase() : 'publish';
	if ( status !== 'publish' && ! ctx.auth ) {
		return [];
	}
	let out = list.filter( ( item ) => item.status === status );
	out = out.filter( ( item ) => matchesSearch( item, where.search ) );

	if ( where.categoryName ) {
		const cat = store.categories.find( ( c ) => c.slug === where.categoryName );
		out = cat ? out.filter( ( p ) => ( p.categoryIds || [] ).includes( cat.databaseId ) ) : [];
	}
	if ( where.categoryId ) {
		out = out.filter( ( p ) => ( p.categoryIds || [] ).includes( where.categoryId ) );
	}
	if ( where.tag ) {
		const t = store.tags.find( ( x ) => x.slug === where.tag );
		out = t ? out.filter( ( p ) => ( p.tagIds || [] ).includes( t.databaseId ) ) : [];
	}
	if ( where.author ) {
		out = out.filter( ( p ) => p.authorId === where.author );
	}
	if ( where.authorName ) {
		const u = store.users.find( ( x ) => x.slug === where.authorName );
		out = u ? out.filter( ( p ) => p.authorId === u.databaseId ) : [];
	}

	return orderPosts( out, where.orderby );
}

function publishedPosts( store ) {
	return store.posts.filter( ( p ) => p.status === 'publish' );
}

function termCount( store, term ) {
	const key = term.__typename === 'Tag' ? 'tagIds' : 'categoryIds';
	return publishedPosts( store ).filter( ( p ) => ( p[ key ] || [] ).includes( term.databaseId ) ).length;
}

function filterTerms( store, list, where = {} ) {
	return [ ...list ]
		.filter( ( term ) => matchesSearch( term, where.search ) )
		.filter( ( term ) => ! where.hideEmpty || termCount( store, term ) > 0 )
		.sort( ( a, b ) => String( a.name ).localeCompare( String( b.name ) ) );
}

function slugify( value ) {
	return String( value || '' )
		.toLowerCase()
		.replace( /[^a-z0-9]+/g, '-' )
		.replace( /^-+|-+$/g, '' );
}

function nextId( store ) {
	return (
		Math.max( 0, ...[ ...store.posts, ...store.pages, ...store.mediaItems ].map( ( i ) => i.databaseId ) ) + 1
	);
}

function findPostForMutation( store, id ) {
	return findByGlobalId( store, id ) || byId( store.posts, id );
}

function requireAuth( ctx, message ) {
	if ( ! ctx.auth ) {
		throw new GraphQLError( message );
	}
}

const rootQuery = {
	generalSettings: ( store ) => store.generalSettings,
	viewer: ( store, args, ctx ) => ( ctx.auth ? byId( store.users, store.viewerId ) : null ),
	node: ( store, args, ctx ) => {
		const hit = findByGlobalId( store, args.id );
		return hit && ( hit.status === undefined || visible( hit, ctx ) ) ? hit : null;
	},
	posts: ( store, args, ctx ) => connection( filterPosts( store, store.posts, args.where || {}, ctx ), args ),
	post: ( store, args, ctx ) => {
		const hit = lookup( store.posts, args.id, args.idType, store );
		return hit && visible( hit, ctx ) ? hit : null;
	},
	pages: ( store, args, ctx ) => connection( filterPosts( store, store.pages, args.where || {}, ctx ), args ),
	page: ( store, args, ctx ) => {
		const hit = lookup( store.pages, args.id, args.idType, store );
		return hit && visible( hit, ctx ) ? hit : null;
	},
	users: ( store, args, ctx ) => {
		// Public requests only see users with published posts, like WPGraphQL.
		const authors = new Set( publishedPosts( store ).map( ( p ) => p.authorId ) );
		const list = store.users
			.filter( ( u ) => ctx.auth || authors.has( u.databaseId ) )
			.filter( ( u ) => matchesSearch( u, args.where?.search ) );
		return connection( list, args );
	},
	user: ( store, args ) => lookup( store.users, args.id, args.idType, store ),
	categories: ( store, args ) => connection( filterTerms( store, store.categories, args.where || {} ), args ),
	category: ( store, args ) => lookup( store.categories, args.id, args.idType, store ),
	tags: ( store, args ) => connection( filterTerms( store, store.tags, args.where || {} ), args ),
	tag: ( store, args ) => lookup( store.tags, args.id, args.idType, store ),
	mediaItems: ( store, args ) =>
		connection( [ ...store.mediaItems ].sort( ( a, b ) => b.databaseId - a.databaseId ), args ),
	mediaItem: ( store, args ) => lookup( store.mediaItems, args.id, args.idType, store ),
};

const rootMutation = {
	createPost: ( store, { input }, ctx ) => {
		requireAuth( ctx, 'Sorry, you are not allowed to create posts as this user' );
		const now = new Date().toISOString().slice( 0, 19 );
		const post = {
			__typename: 'Post',
			databaseId: nextId( store ),
			title: input.title || '',
			slug: input.slug || slugify( input.title ) || `post-${ Date.now() }`,
			content: input.content || '',
			excerpt: input.excerpt || '',
			status: String( input.status || 'DRAFT' ).toLowerCase(),
			date: now,
			modified: now,
			authorId: store.viewerId,
			categoryIds: [],
			tagIds: [],
			featuredImageId: null,
			commentCount: 0,
		};
		store.posts.push( post );
		return { clientMutationId: input.clientMutationId ?? null, post };
	},
	updatePost: ( store, { input }, ctx ) => {
		requireAuth( ctx, 'Sorry, you are not allowed to edit this post' );
		const post = findPostForMutation( store, input.id );
		if ( ! post || post.__typename !== 'Post' ) {
			throw new GraphQLError( `No post exists with the id: ${ input.id }` );
		}
		[ 'title', 'content', 'excerpt', 'slug' ].forEach( ( key ) => {
			if ( input[ key ] !== undefined && input[ key ] !== null ) {
				post[ key ] = input[ key ];
			}
		} );
		if ( input.status ) {
			post.status = String( input.status ).toLowerCase();
		}
		post.modified = new Date().toISOString().slice( 0, 19 );
		return { clientMutationId: input.clientMutationId ?? null, post };
	},
	deletePost: ( store, { input }, ctx ) => {
		requireAuth( ctx, 'Sorry, you are not allowed to delete posts as this user' );
		const post = findPostForMutation( store, input.id );
		if ( ! post || post.__typename !== 'Post' ) {
			throw new GraphQLError( `No post exists with the id: ${ input.id }` );
		}
		const snapshot = { ...post };
		if ( input.forceDelete ) {
			store.posts.splice( store.posts.indexOf( post ), 1 );
		} else {
			post.status = 'trash';
			snapshot.status = 'trash';
		}
		return {
			clientMutationId: input.clientMutationId ?? null,
			deletedId: globalId( post ),
			post: snapshot,
		};
	},
};

function childList( store, parent, source, ctx ) {
	switch ( parent ) {
		case 'Post': {
			// Called for categories / tags; the field name decides which.
			return null;
		}
		case 'User':
			return orderPosts(
				store.posts.filter( ( p ) => p.authorId === source.databaseId && visible( p, ctx ) ),
				null
			);
		case 'Category':
			return orderPosts(
				publishedPosts( store ).filter( ( p ) => ( p.categoryIds || [] ).includes( source.databaseId ) ),
				null
			);
		case 'Tag':
			return orderPosts(
				publishedPosts( store ).filter( ( p ) => ( p.tagIds || [] ).includes( source.databaseId ) ),
				null
			);
		default:
			return [];
	}
}

function formatted( value, format, wrap ) {
	const text = value === undefined || value === null ? null : String( value );
	if ( text === null || format === 'RAW' || ! wrap ) {
		return text;
	}
	return `<p>${ text }</p>\n`;
}

/**
 * Field resolver for executeSync( { fieldResolver } ).
 * contextValue: { store, auth }.
 *
 * @param {Object} source  Parent value.
 * @param {Object} args    Field arguments.
 * @param {Object} ctx     Context.
 * @param {Object} info    Resolve info.
 */
export function fieldResolver( source, args, ctx, info ) {
	const { store } = ctx;
	const parent = info.parentType.name;
	const field = info.fieldName;

	if ( parent === 'RootQuery' && rootQuery[ field ] ) {
		return rootQuery[ field ]( store, args, ctx );
	}
	if ( parent === 'RootMutation' && rootMutation[ field ] ) {
		return rootMutation[ field ]( store, args, ctx );
	}

	if ( source && source.__typename ) {
		const returnName = getNamedType( info.returnType ).name;

		if ( /Connection$/.test( returnName ) ) {
			if ( parent === 'Post' && field === 'categories' ) {
				return connection(
					filterTerms( store, store.categories.filter( ( c ) => ( source.categoryIds || [] ).includes( c.databaseId ) ) ),
					args
				);
			}
			if ( parent === 'Post' && field === 'tags' ) {
				return connection(
					filterTerms( store, store.tags.filter( ( t ) => ( source.tagIds || [] ).includes( t.databaseId ) ) ),
					args
				);
			}
			return connection( childList( store, parent, source, ctx ) || [], args );
		}

		switch ( field ) {
			case 'id':
				return globalId( source );
			case 'uri':
				return uriOf( source );
			case 'link':
				return store.site + uriOf( source );
			case 'author': {
				const user = byId( store.users, source.authorId );
				return user ? { node: user } : null;
			}
			case 'featuredImage': {
				const media = source.featuredImageId ? byId( store.mediaItems, source.featuredImageId ) : null;
				return media ? { node: media } : null;
			}
			case 'title':
				return formatted( source.title, args.format, false );
			case 'content':
				return formatted( source.content, args.format, true );
			case 'excerpt':
				return formatted( source.excerpt, args.format, true );
			case 'email':
				return ctx.auth ? source.email ?? null : null;
			case 'count':
				return termCount( store, source );
			case 'sourceUrl':
				return uploadUrl( store, source, args.size );
			case 'mediaItemUrl':
				return uploadUrl( store, source );
			default:
				break;
		}
	}

	const value = source ? source[ field ] : undefined;
	return typeof value === 'function' ? value( args, ctx, info ) : value;
}
