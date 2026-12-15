"use client";
import { AonAdminBody } from "@/components/admin/AonAdminBody";

// Review is cookie-authenticated (like Events), so no admin wallet is needed.
export default function AdminAlwaysOnPage() {
  return <AonAdminBody />;
}
