"use client";
import { WrappedBody } from "@/components/admin/WrappedBody";

// Read only: the console cookie is enough (no admin wallet needed).
export default function AdminWrappedPage() {
  return <WrappedBody />;
}
