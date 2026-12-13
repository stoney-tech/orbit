import {sqliteTable,text,integer,real,index,uniqueIndex,customType} from 'drizzle-orm/sqlite-core';
export const downloadGateway=sqliteTable('download_gateway',{id:text('id').primaryKey(),url:text('url').notNull(),updatedAt:integer('updated_at').notNull()});
export const youtubeDownloads=sqliteTable('youtube_downloads',{id:text('id').primaryKey(),userId:text('user_id').notNull(),videoId:text('video_id').notNull(),backendId:text('backend_id').notNull(),trackId:text('track_id'),status:text('status').notNull().default('pending'),title:text('title').notNull(),size:integer('size').notNull().default(0),createdAt:integer('created_at').notNull()});
const caseInsensitiveText=customType<{data:string}>({dataType(){return 'text COLLATE NOCASE';}});
export const orbitUsers=sqliteTable('orbit_users',{id:text('id').primaryKey(),username:caseInsensitiveText('username').notNull().unique(),salt:text('salt').notNull(),passwordHash:text('password_hash').notNull(),avatar:text('avatar'),createdAt:integer('created_at').notNull()});
export const orbitSessions=sqliteTable('orbit_sessions',{tokenHash:text('token_hash').primaryKey(),userId:text('user_id').notNull().references(()=>orbitUsers.id),expiresAt:integer('expires_at').notNull()},t=>[index('sessions_user').on(t.userId)]);
export const orbitOwnerClaim=sqliteTable('orbit_owner_claim',{id:text('id').primaryKey(),username:text('username').notNull(),tokenHash:text('token_hash').notNull(),expiresAt:integer('expires_at').notNull(),userId:text('user_id').references(()=>orbitUsers.id)});
export const orbitUserMusic=sqliteTable('orbit_user_music',{userId:text('user_id').primaryKey().references(()=>orbitUsers.id),data:text('data').notNull()});
export const communityPlaylists=sqliteTable('community_playlists',{id:text('id').primaryKey(),userId:text('user_id').notNull().references(()=>orbitUsers.id),name:text('name').notNull(),tracks:text('tracks').notNull(),createdAt:integer('created_at').notNull()});
export const libraryDeletions=sqliteTable('library_deletions',{id:text('id').primaryKey()});
export const uploadedTracks=sqliteTable('uploaded_tracks',{
 id:text('id').primaryKey(),
 fingerprint:text('fingerprint').notNull().unique(),
 title:text('title').notNull(),
 artist:text('artist').notNull(),
 album:text('album').notNull(),
 duration:real('duration').notNull(),
 size:integer('size').notNull(),
 mime:text('mime').notNull(),
 artwork:text('artwork'),
 albumArtist:text('album_artist'),
 trackNumber:integer('track_number'),
 discNumber:integer('disc_number'),
 ownerId:text('owner_id').references(()=>orbitUsers.id),
 visibility:text('visibility').notNull().default('public'),
 status:text('status').notNull().default('pending'),
 createdAt:integer('created_at').notNull(),
},t=>[index('uploads_owner').on(t.ownerId)]);
export const adminUnlockAttempts=sqliteTable('admin_unlock_attempts',{
 key:text('key').primaryKey(),
 attempts:integer('attempts').notNull(),
 expiresAt:integer('expires_at').notNull(),
});
export const gatewayConnection=sqliteTable('gateway_connection',{
 id:text('id').primaryKey(),
 url:text('url').notNull(),
 updatedAt:integer('updated_at').notNull(),
});

export const publicPlayCounts=sqliteTable('public_play_counts',{id:text('id').primaryKey(),plays:integer('plays').notNull().default(0)});
export const publicPlayReceipts=sqliteTable('public_play_receipts',{id:text('id').primaryKey(),expiresAt:integer('expires_at').notNull()});
export const orbitUserAccess=sqliteTable('orbit_user_access',{userId:text('user_id').primaryKey().references(()=>orbitUsers.id),blocked:integer('blocked').notNull().default(0)});
export const orbitPasswordResets=sqliteTable('orbit_password_resets',{userId:text('user_id').primaryKey().references(()=>orbitUsers.id),tokenHash:text('token_hash').notNull().unique(),expiresAt:integer('expires_at').notNull()});
export const orbitUserThemes=sqliteTable('orbit_user_themes',{userId:text('user_id').primaryKey().references(()=>orbitUsers.id),data:text('data').notNull()});
export const orbitStreamItems = sqliteTable('orbit_stream_items', {
 id: text('id').primaryKey(),
 userId: text('user_id').notNull().references(() => orbitUsers.id, {onDelete: 'cascade'}),
 title: text('title').notNull(),
 catalogKey: text('catalog_key'),
 url: text('url').notNull(),
 position: real('position').notNull().default(0),
 duration: real('duration').notNull().default(0),
 playbackSession: text('playback_session'),
 playbackSequence: integer('playback_sequence').notNull().default(0),
 dismissed: integer('dismissed').notNull().default(0),
 updatedAt: integer('updated_at').notNull(),
}, table => [index('stream_items_user_updated').on(table.userId, table.updatedAt), uniqueIndex('stream_items_user_catalog').on(table.userId, table.catalogKey)]);

export const orbitStreamProviders = sqliteTable('orbit_stream_providers', {
 id: text('id').primaryKey(),
 userId: text('user_id').notNull().references(() => orbitUsers.id, {onDelete: 'cascade'}),
 provider: text('provider').notNull(),
 sealedKey: text('sealed_key').notNull(),
});

export const orbitStreamWatchlist = sqliteTable('orbit_stream_watchlist', {
 userId: text('user_id').notNull().references(() => orbitUsers.id, {onDelete:'cascade'}),
 itemKey: text('item_key').notNull(),
 metadata: text('metadata').notNull(),
 createdAt: integer('created_at').notNull(),
}, table => [
 uniqueIndex('stream_watchlist_identity').on(table.userId,table.itemKey),
 index('stream_watchlist_recent').on(table.userId,table.createdAt),
]);

export const orbitStreamIdentityAliases = sqliteTable('orbit_stream_identity_aliases', {
 userId: text('user_id').notNull().references(() => orbitUsers.id, {onDelete:'cascade'}),
 aliasKey: text('alias_key').notNull(),
 canonicalKey: text('canonical_key').notNull(),
 imdbId: text('imdb_id').notNull(),
 metadata: text('metadata').notNull(),
}, table => [
 uniqueIndex('stream_identity_alias').on(table.userId,table.aliasKey),
 index('stream_identity_canonical').on(table.userId,table.canonicalKey),
]);

export const orbitVideoWorkers = sqliteTable('orbit_video_workers',{
 deviceId:text('device_id').primaryKey(),
 owner:text('owner').notNull(),
 seen:integer('seen').notNull(),
 localTorBox:integer('local_torbox').notNull().default(0),
 torboxSearchSeen:integer('torbox_search_seen').notNull().default(0),
},table => [index('orbit_video_worker_activity').on(table.owner,table.seen)]);

export const orbitVideoJobs = sqliteTable('orbit_video_jobs',{
 id:text('id').primaryKey(),
 owner:text('owner').notNull(),
 deviceId:text('device_id').notNull(),
 reference:text('reference').notNull(),
 sourceMode:text('source_mode').notNull().default('website'),
 lookup:text('lookup'),
 status:text('status').notNull(),
 createdAt:integer('created_at').notNull(),
 updatedAt:integer('updated_at').notNull(),
 expiresAt:integer('expires_at').notNull(),
 duration:real('duration'),
 segmentCount:integer('segment_count').notNull().default(0),
 segmentSeconds:real('segment_seconds').notNull().default(0),
 segmentDurations:text('segment_durations').notNull().default('[]'),
 skipSegments:text('skip_segments'),
 bytes:integer('bytes').notNull().default(0),
 failure:text('failure'),
 failureCode:text('failure_code'),
 sourceOffers:text('source_offers'),
 cleaned:integer('cleaned').notNull().default(0),
},table => [
 index('orbit_video_jobs_device').on(table.owner,table.deviceId,table.status,table.updatedAt),
 index('orbit_video_jobs_cleanup').on(table.cleaned,table.expiresAt),
]);


export const orbitTorBoxSearches = sqliteTable('orbit_torbox_searches',{
 id:text('id').primaryKey(),
 owner:text('owner').notNull().references(() => orbitUsers.id,{onDelete:'cascade'}),
 deviceId:text('device_id').notNull(),
 query:text('query').notNull(),
 cursor:text('cursor'),
 status:text('status').notNull(),
 createdAt:integer('created_at').notNull(),
 expiresAt:integer('expires_at').notNull(),
 result:text('result'),
 failure:text('failure'),
},table => [
 index('orbit_torbox_search_device').on(table.owner,table.deviceId,table.status,table.createdAt),
 index('orbit_torbox_search_expiry').on(table.expiresAt),
]);
