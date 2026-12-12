import type { UserRole } from "@/config/roles";

/** A signed-in person's profile, stored at users/{uid}. */
export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  /** Roles this person also acts in, on top of `role` (see EXTRA_ROLE_CHOICES). Set by admins. */
  extraRoles?: string[];
  /** For client users: the clients/{id} record they belong to. */
  clientId?: string;
  clientIdLabel?: string;
  /** For staff: their employees/{id} record. */
  employeeId?: string;
  employeeIdLabel?: string;
  /** For investors (and admins who invest): their investor ID, e.g. "FTI-001", given on their first investment. */
  investorNo?: string;
  /** Admins turn the in-app voice assistant (Claude) on for chosen people, to control its cost. */
  voiceAssistant?: boolean;
  active: boolean;
  createdAt?: number;
  updatedAt?: number;
}

/** Fields every stored record gets automatically. */
export interface BaseRecord {
  id: string;
  createdAt?: number;
  updatedAt?: number;
  createdBy?: string;
  /** Owner of the record, for modules where staff only see their own entries. */
  userId?: string;
  userName?: string;
  [field: string]: unknown;
}
