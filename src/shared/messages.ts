import type { BookItem, CatalogOptions } from "./catalog";
import type { SmartEduCredential, WebsiteSession } from "./auth-token";
import type { ClassroomResource } from "./classroom";
import type { ClassroomContents, ClassroomEdition } from "./classroom-catalog";

export type BookClassroomEditionsResponse = { ok: boolean; editions?: ClassroomEdition[]; error?: string };
export type ClassroomContentsResponse = { ok: boolean; contents?: ClassroomContents; error?: string };

export type GetClassroomResourcesRequest = {
  type: "getClassroomResources";
  pageUrl: string;
};

export type DownloadClassroomResourcesRequest = {
  type: "downloadClassroomResources";
  pageUrl: string;
  jobId: string;
  resourceKeys: string[];
  videoQualities?: Record<string, string>;
};

export type ClassroomResourcesResponse = {
  ok: boolean;
  title?: string;
  resources?: ClassroomResource[];
  error?: string;
};

export type DownloadCurrentPageRequest = {
  type: "downloadCurrentPage";
  pageUrl: string;
};

export type DownloadResourceRequest = {
  type: "downloadResource";
  contentId: string;
  contentType: string;
};

export type BatchDownloadResource = {
  contentId: string;
  contentType: string;
};

export type DownloadResourcesRequest = {
  type: "downloadResources";
  jobId: string;
  resources: BatchDownloadResource[];
};

export type SaveCredentialRequest = {
  type: "saveCredential";
  credential: SmartEduCredential;
};

export type GetTokenStatusRequest = {
  type: "getTokenStatus";
  website?: WebsiteSession;
};

export type ClearTokenRequest = {
  type: "clearToken";
  previousAccessToken?: string;
};

export type OpenLoginPageRequest = {
  type: "openLoginPage";
};

export type OpenLoginPageResponse = {
  ok: boolean;
  loginPageOpened?: boolean;
  error?: string;
};

export type GetCatalogRequest = {
  type: "getCatalog";
  forceRefresh?: boolean;
};

export type ExtensionRequest =
  | { type: "getCatalogOptions" }
  | { type: "getBookClassroomEditions"; contentId: string }
  | { type: "getClassroomContents"; materialId: string }
  | DownloadCurrentPageRequest
  | DownloadResourceRequest
  | DownloadResourcesRequest
  | SaveCredentialRequest
  | GetTokenStatusRequest
  | ClearTokenRequest
  | OpenLoginPageRequest
  | GetClassroomResourcesRequest
  | DownloadClassroomResourcesRequest
  | GetCatalogRequest;

export type DownloadCurrentPageResponse = {
  ok: boolean;
  title?: string;
  filename?: string;
  downloadId?: number;
  videoJobId?: string;
  error?: string;
};

export type DownloadResourceResponse = DownloadCurrentPageResponse;

export type BatchDownloadResult = {
  contentId: string;
  ok: boolean;
  title?: string;
  filename?: string;
  downloadId?: number;
  videoJobId?: string;
  error?: string;
};

export type DownloadResourcesResponse = {
  ok: boolean;
  jobId: string;
  results?: BatchDownloadResult[];
  error?: string;
};

export type BatchDownloadProgressMessage = {
  type: "batchDownloadProgress";
  jobId: string;
  completed: number;
  total: number;
  succeeded: number;
  failed: number;
};

export type TokenStatusResponse = {
  ok: boolean;
  hasToken: boolean;
  startLogin?: boolean;
  updatedAt?: string;
};

export type CatalogResponse = {
  ok: boolean;
  books?: BookItem[];
  updatedAt?: string;
  fromCache?: boolean;
  error?: string;
};

export type CatalogOptionsResponse = {
  ok: boolean;
  options?: CatalogOptions;
  error?: string;
};

export type TokenStatusChangedMessage = {
  type: "tokenStatusChanged";
  hasToken: boolean;
  updatedAt?: string;
};

export type ExtensionResponse =
  | OpenLoginPageResponse
  | BookClassroomEditionsResponse
  | ClassroomContentsResponse
  | DownloadCurrentPageResponse
  | DownloadResourceResponse
  | DownloadResourcesResponse
  | TokenStatusResponse
  | CatalogResponse
  | CatalogOptionsResponse
  | ClassroomResourcesResponse
  | { ok: boolean; error?: string };
