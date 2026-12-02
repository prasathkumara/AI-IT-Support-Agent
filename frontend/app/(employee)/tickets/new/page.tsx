"use client";

// /tickets/new — the Create Ticket page. It wraps the existing form and sends
// the employee back to the ticket list when they submit or cancel.
import { useRouter } from "next/navigation";

import { NewTicketForm } from "@/components/tickets/NewTicketForm";
import { PageHeading } from "@/components/ui/PageHeading";

export default function CreateTicketPage() {
  const router = useRouter();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeading title="Create Ticket" subtitle="Tell the IT team what's wrong and they'll follow up." />
      <NewTicketForm onCreated={() => router.push("/tickets")} onCancel={() => router.push("/tickets")} />
    </div>
  );
}
