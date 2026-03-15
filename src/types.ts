export type UserRole = 'admin' | 'inspector' | 'client';

export interface User {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  role: UserRole;
  createdAt: string;
}

export type PropertyType = 'house' | 'apartment' | 'commercial';

export interface Property {
  id: string;
  address: string;
  city: string;
  ownerName: string;
  type: PropertyType;
  imageUrl: string;
  createdBy: string;
  createdAt: string;
}

export type InspectionStatus = 'draft' | 'in_progress' | 'completed';
export type InspectionType = 'entry' | 'exit' | 'routine';

export interface Inspection {
  id: string;
  propertyId: string;
  inspectorId: string;
  status: InspectionStatus;
  type: InspectionType;
  date: string;
  summary: string;
  signatureUrl?: string;
}

export type ItemCondition = 'new' | 'good' | 'fair' | 'poor' | 'damaged';

export interface InspectionItem {
  id: string;
  inspectionId: string;
  area: string;
  item: string;
  condition: ItemCondition;
  notes: string;
  photos: string[];
}
