begin;

alter table public.clients
  add column if not exists event_type text;

alter table public.invoices
  add column if not exists gst_percent numeric(5, 2) not null default 0 check (gst_percent >= 0 and gst_percent <= 100),
  add column if not exists payment_method text;

commit;
