type Table<Row extends Record<string, unknown>> = {
  Row: Row;
  Insert: Partial<Row>;
  Update: Partial<Row>;
  Relationships: [];
};

export interface SupabaseGalleryRow extends Record<string, unknown> {
  id: string;
  studio_id: string;
  client_id: string | null;
  client_name: string | null;
  client_email: string | null;
  client_phone: string | null;
  event_type: string | null;
  event_date: string | null;
  title: string;
  slug: string;
  description: string;
  share_token: string;
  cover_photo_id: string | null;
  status: 'draft' | 'published' | 'archived';
  password_hash: string | null;
  expires_at: string | null;
  allow_downloads: boolean;
  allow_favorites: boolean;
  allow_comments: boolean;
  allow_selection: boolean;
  selection_limit: number | null;
  selection_status: 'open' | 'submitted' | 'reopened';
  watermark_enabled: boolean;
  white_label: boolean;
  photo_count: number;
  total_size_bytes: number;
  view_count: number;
  last_accessed_at: string | null;
  selection_submitted_at: string | null;
  selection_submitted_by: string | null;
  selection_submitted_email: string | null;
  selection_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupabasePhotoRow extends Record<string, unknown> {
  id: string;
  studio_id: string;
  folder_id: string | null;
  primary_gallery_id: string | null;
  uploaded_by: string | null;
  filename: string;
  original_filename: string;
  mime_type: string;
  file_type: 'image' | 'raw';
  extension: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  storage_provider: 'r2' | 'local';
  storage_key: string;
  thumbnail_key: string | null;
  upload_status: 'pending' | 'completed' | 'failed';
  exif: Record<string, unknown>;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface SupabaseGalleryPhotoRow extends Record<string, unknown> {
  id: string;
  studio_id: string;
  gallery_id: string;
  photo_id: string;
  sort_order: number;
  created_at: string;
}

export interface SupabaseFavoriteRow extends Record<string, unknown> {
  id: string;
  studio_id: string;
  gallery_id: string;
  photo_id: string;
  client_key: string;
  client_session_id: string;
  user_id: string | null;
  visitor_id: string | null;
  client_name: string | null;
  client_email: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupabaseSubmissionRow extends Record<string, unknown> {
  id: string;
  studio_id: string;
  gallery_id: string;
  visitor_id: string | null;
  client_session_id: string;
  client_name: string;
  client_email: string;
  selected_photo_ids: string[];
  message: string;
  submission_status: 'submitted' | 'reopened';
  submission_reference: string;
  submitted_at: string;
  reopened_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupabaseCommentRow extends Record<string, unknown> {
  id: string;
  studio_id: string;
  gallery_id: string;
  photo_id: string | null;
  user_id: string | null;
  visitor_id: string | null;
  author_name: string;
  author_email: string | null;
  author_role: 'client' | 'studio';
  body: string;
  created_at: string;
  updated_at: string;
}

export interface SupabaseStudioRow extends Record<string, unknown> {
  id: string;
  owner_id: string;
  name: string;
  slug: string;
  contact_email: string | null;
  phone: string | null;
  address: string | null;
  logo_url: string | null;
  watermark_text: string;
  brand_color: string;
}

export interface SupabaseProfileRow extends Record<string, unknown> {
  id: string;
  email: string;
  full_name: string;
  phone_number: string | null;
  account_role: 'studio_owner' | 'studio_team' | 'client' | 'super_admin';
  is_suspended: boolean;
}

export interface SupabaseSharedGallery {
  gallery: {
    id: string;
    title: string;
    description: string;
    status: 'draft' | 'published' | 'archived';
    expiresAt: string | null;
    passwordProtected: boolean;
    allowFavorites: boolean;
    allowComments: boolean;
    allowSelection: boolean;
    selectionLimit: number | null;
    watermarkEnabled: boolean;
    photoCount: number;
  };
  photos: Array<{
    id: string;
    filename: string;
    mimeType: string;
    fileType: 'image' | 'raw';
    sizeBytes: number;
    width: number | null;
    height: number | null;
    sortOrder: number;
  }>;
}

export interface PhoenixoraDatabase {
  public: {
    Tables: {
      profiles: Table<SupabaseProfileRow>;
      studios: Table<SupabaseStudioRow>;
      galleries: Table<SupabaseGalleryRow>;
      photos: Table<SupabasePhotoRow>;
      gallery_photos: Table<SupabaseGalleryPhotoRow>;
      favorites: Table<SupabaseFavoriteRow>;
      gallery_submissions: Table<SupabaseSubmissionRow>;
      comments: Table<SupabaseCommentRow>;
    };
    Views: Record<string, never>;
    Functions: {
      get_shared_gallery: {
        Args: { p_share_token: string } & Record<string, unknown>;
        Returns: SupabaseSharedGallery | null;
      };
      submit_shared_gallery_favorites: {
        Args: {
          p_share_token: string;
          p_photo_ids: string[];
          p_guest_session_id: string;
          p_client_name?: string | null;
          p_client_email?: string | null;
          p_message?: string;
        } & Record<string, unknown>;
        Returns: { submissionReference: string; selectedPhotoIds: string[] };
      };
      submit_shared_gallery_favorites_v2: {
        Args: {
          p_share_token: string;
          p_photo_ids: string[];
          p_guest_session_id: string;
          p_client_name?: string | null;
          p_client_email?: string | null;
          p_message?: string;
          p_gateway_unlocked?: boolean;
        } & Record<string, unknown>;
        Returns: { submissionReference: string; selectedPhotoIds: string[] };
      };
      toggle_shared_gallery_favorite: {
        Args: {
          p_share_token: string;
          p_photo_id: string;
          p_guest_session_id: string;
          p_favorited: boolean;
          p_gateway_unlocked?: boolean;
          p_client_name?: string | null;
          p_client_email?: string | null;
          p_note?: string | null;
        } & Record<string, unknown>;
        Returns: {
          favorited: boolean;
          favoritesCount: number;
          selectedCount: number;
          selectionLimit: number | null;
        };
      };
      clear_shared_gallery_favorites: {
        Args: {
          p_share_token: string;
          p_guest_session_id: string;
          p_gateway_unlocked?: boolean;
        } & Record<string, unknown>;
        Returns: number;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}
