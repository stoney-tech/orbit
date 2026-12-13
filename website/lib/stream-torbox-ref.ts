export const torBoxKinds = ['torrent','usenet','webdl'] as const;
export type TorBoxKind = typeof torBoxKinds[number];
export type TorBoxReference = {torrentId:number;fileId:number;kind?:TorBoxKind};
export type TorBoxVideo = TorBoxReference & {title:string};

export function torBoxId(value:unknown):value is number {
 return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function torBoxKind(value:unknown):value is TorBoxKind {
 return typeof value === 'string' && torBoxKinds.some(kind => kind === value);
}

export function torBoxReference(value:unknown):TorBoxReference|null {
 if (!value || typeof value !== 'object') return null;
 const {torrentId,fileId,kind} = value as Record<string,unknown>;
 if (!torBoxId(torrentId) || !torBoxId(fileId) || (kind !== undefined && !torBoxKind(kind))) return null;
 return kind && kind !== 'torrent' ? {torrentId,fileId,kind} : {torrentId,fileId};
}

export function formatTorBoxReference({torrentId,fileId,kind}:TorBoxReference) {
 return `torbox:${kind && kind !== 'torrent' ? kind + ':' : ''}${torrentId}:${fileId}`;
}

export function parseTorBoxReference(value:string) {
 const match = /^torbox:(?:(usenet|webdl):)?(0|[1-9][0-9]{0,15}):(0|[1-9][0-9]{0,15})$/.exec(value);
 return match ? torBoxReference({kind:match[1],torrentId:Number(match[2]),fileId:Number(match[3])}) : null;
}
