export type AnnouncementScope = 'CHURCH';
export type AnnouncementStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

export interface Announcement {
  id: string;
  scope: AnnouncementScope;
  church: string | null;
  church_name: string | null;
  title: string;
  body: string;
  category: string;
  status: AnnouncementStatus;
  publish_at: string | null;
  author_name: string;
  created_at: string;
  updated_at: string;
}

export interface CommunicationContext {
  can_manage: boolean;
  can_manage_all: boolean;
  manageable_church_ids: string[];
  churches: Array<{ church_id: string; name: string }>;
}

export interface AnnouncementWriteRequest {
  scope: AnnouncementScope;
  church_id: string;
  title: string;
  body: string;
  category: string;
  status: AnnouncementStatus;
}
