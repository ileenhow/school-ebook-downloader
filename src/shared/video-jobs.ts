import type { VideoProgress } from "./video";

export type VideoJob = VideoProgress & {
  id: string;
  resourceKey: string;
  title: string;
  filename: string;
  status: "queued" | "downloading" | "saving" | "complete" | "failed" | "cancelled";
  createdAt: number;
  updatedAt: number;
  downloadId?: number;
  error?: string;
};

export function isActiveVideoJob(job: VideoJob): boolean {
  return ["queued", "downloading", "saving"].includes(job.status);
}

export type VideoRequest =
  | { type: "getVideoJobs" }
  | { type: "cancelVideoJob"; jobId: string }
  | { type: "authorizeVideoRequest"; jobId: string; url: string }
  | { type: "videoProgress"; jobId: string; progress: VideoProgress }
  | { type: "videoFailed"; jobId: string; error: string; authExpired?: boolean }
  | { type: "saveVideoFile"; jobId: string; blobUrl: string };

export type VideoReply = {
  ok: boolean;
  jobs?: VideoJob[];
  authorization?: string;
  error?: string;
};

export type OffscreenRequest =
  | { target: "videoOffscreen"; type: "runVideo"; jobId: string; playlistUrl: string }
  | { target: "videoOffscreen"; type: "cancelVideo" | "releaseVideo"; jobId: string };
