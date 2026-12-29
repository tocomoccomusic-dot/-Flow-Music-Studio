export interface FlowTrack {
  id: string;
  orderNumber: number | null;
  title: string;
  artist: string;
  durationSec: number;
  duration: string;
  bpm: number | null;
  musicalKey: string | null;
  genre: string;
  description: string;
  soundPrompt: string | null;
  audioUrl: string | null;
  wavUrl: string | null;
  imageUrl: string | null;
  playCount: number;
  favoriteCount: number;
  createdAt: string | null;
  opType: string | null;
  flowUrl: string;
  hasVocals: boolean;
}

export interface FlowPlaylist {
  id: string;
  name: string;
  description: string;
  creator: string;
  privacy: string;
  createdAt: string | null;
  numSongs: number;
  totalDurationSec: number;
  avgBpm: number | null;
  previewImageUrls: string[];
  sourceUrl: string;
  tracks: FlowTrack[];
}

export interface SequenceResult {
  arcSummary: string;
  orderedIds: string[];
  transitionNotes?: Array<{
    id: string;
    phase: string;
    note: string;
  }>;
}
