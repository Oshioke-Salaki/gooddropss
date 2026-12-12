"use client";
import { CoverageBody } from "@/components/admin/CoverageBody";

// Read only: the console cookie is enough (no admin wallet needed).
export default function AdminCoveragePage() {
  return <CoverageBody />;
}
