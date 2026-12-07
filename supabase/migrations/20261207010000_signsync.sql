-- SignSync: e-signatures on DocuFlow documents. generated_documents.status is left alone (draft/sent/void);
-- "signed" is simply a row in doc_signatures.

alter table public.generated_documents
  add column if not exists signature_required boolean not null default false,
  add column if not exists doc_hash text,
  add column if not exists sign_expires_at timestamptz;

create table if not exists public.doc_signatures (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.generated_documents(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  signer_name text not null,
  signer_email text,
  signed_at timestamptz not null default now(),
  ip_address text,
  user_agent text,
  doc_hash text not null,
  consent_text text not null,
  created_at timestamptz not null default now()
);

-- One signer per document for now (v1), and it makes a double submit impossible.
create unique index if not exists doc_signatures_one_per_document on public.doc_signatures (document_id);
create index if not exists doc_signatures_user_signed on public.doc_signatures (user_id, signed_at desc);

alter table public.doc_signatures enable row level security;
drop policy if exists "doc_signatures select own" on public.doc_signatures;
create policy "doc_signatures select own" on public.doc_signatures
  for select to authenticated using (user_id = auth.uid());
