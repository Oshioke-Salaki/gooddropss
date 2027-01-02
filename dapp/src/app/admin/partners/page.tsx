"use client";
import { PartnersBody } from "@/components/admin/PartnersBody";

// Read only: the console cookie is enough (no admin wallet needed).
export default function AdminPartnersPage() {
  return <PartnersBody />;
}
