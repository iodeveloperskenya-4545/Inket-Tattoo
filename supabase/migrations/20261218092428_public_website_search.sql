-- Public website search index and RPC.
-- Searchable content is intentionally limited to public studio information.

create extension if not exists pg_trgm with schema extensions;

create table if not exists public.public_search_documents (
  id text primary key,
  category text not null check (category in ('style','booking')),
  title text not null,
  description text not null default '',
  search_terms text not null default '',
  target text not null,
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  search_vector tsvector generated always as (
    to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(description,'') || ' ' || coalesce(search_terms,''))
  ) stored
);

create index if not exists public_search_documents_search_vector_idx
  on public.public_search_documents using gin (search_vector);
create index if not exists public_search_documents_title_trgm_idx
  on public.public_search_documents using gin (title extensions.gin_trgm_ops);

alter table public.public_search_documents enable row level security;
revoke all on table public.public_search_documents from public, anon, authenticated;

insert into public.public_search_documents (id,category,title,description,search_terms,target,is_active)
values
('style-fine-line','style','Fine line tattoos','Precision hairline ink, delicate botanicals, minimal silhouettes, micro-architectural linework and soft shading. Best for understated designs on forearms, collarbones, ribs and ankles.','fine line fine-line single needle delicate minimalist botanical wildflower flower script tiny small tattoo first tattoo subtle thin line','style:fine-line',true),
('style-blackwork','style','Blackwork tattoos','Bold black pigment, geometric patterns, mandalas, dotwork gradients, ornamental silhouettes and high-contrast solid black designs.','blackwork black work geometric geometry mandala dotwork dark ink bold solid black sacred patterns sleeve','style:blackwork',true),
('style-realism','style','Realism tattoos','Photographic tattoo art with lifelike portraits, wildlife, flowers, sculptures, detailed textures and soft black-and-grey tonal shading.','realism realistic portrait photo animal wildlife owl rose flower sculpture black grey grayscale detailed shading','style:realism',true),
('style-traditional','style','Traditional tattoos','Classic tattoo designs with confident outlines, iconic roses, daggers, swallows, snakes, panthers and rich saturated colours or monochrome shading.','traditional neo traditional old school classic flash rose dagger swallow snake panther colour color bold outline','style:traditional',true),
('style-lettering','style','Lettering tattoos','Custom script, names, meaningful dates, Roman numerals, quotes, calligraphy, serif and gothic typography, hand-spaced for the chosen placement.','lettering script text words name names date roman numerals quote quotes calligraphy typography gothic old english writing','style:lettering',true),
('style-cover-up','style','Cover-up tattoos','Custom rework and transformation designs that conceal or incorporate older tattoos using darker values, layered textures, botanicals, blackwork or realism.','cover up cover-up rework old existing faded unwanted tattoo hide conceal transform correction redesign','style:cover-up',true),
('booking-deposit','booking','Booking deposit and payment','A booking requires a deposit of at least 60% of the tattoo design price. After submitting a request, the studio contacts you using the email or phone number on your account to arrange the deposit.','booking deposit payment cost pay 60 percent sixty percent reservation appointment request confirm',' #book',true),
('booking-process','booking','How to book a tattoo session','Choose your tattoo style and size, enter your body placement and town, select a preferred date and available time, add notes and submit your booking request. Every request is reviewed and confirmed personally by the studio.','book booking appointment session request reserve schedule date time slot choose style size placement location town form submit','#book',true),
('booking-design','booking','Upload your tattoo design reference','Include a picture of your ideal tattoo design with your booking request. Accepted formats are JPG, JPEG, PNG and WEBP, with a maximum file size of 5 MB and one image per request.','design picture image upload reference inspiration idea photo jpg jpeg png webp 5 mb attachment tattoo artwork','#book',true),
('booking-preparation','booking','Preparing for your tattoo session','The studio provides bespoke stencils tailored to your placement and skin tone, uses single-use cartridges and hospital-grade barrier setup, and personally reviews the design before confirming your slot or house call.','prepare preparation safety hygiene sterile single use cartridges stencil skin tone personal review house call appointment','#book',true)
on conflict (id) do update set
  category=excluded.category,title=excluded.title,description=excluded.description,
  search_terms=excluded.search_terms,target=excluded.target,is_active=excluded.is_active,updated_at=now();

update public.public_search_documents set target='#book' where target=' #book';

create or replace function public.search_public_content(p_query text, p_limit integer default 10)
returns table (id text,category text,title text,description text,target text,relevance real)
language plpgsql stable security definer
set search_path=public,extensions,pg_temp
as $$
declare
  v_query text := trim(regexp_replace(coalesce(p_query,''), '\\s+', ' ', 'g'));
begin
  if char_length(v_query)<2 or char_length(v_query)>80 then return; end if;
  return query
  with settings_content as (
    select 'setting-'||s.key as id,
      case when s.key='address' then 'studio' when s.key='hours' then 'hours'
        when s.key in ('phone','whatsapp','email') then 'contact'
        when s.key like 'price_%' then 'pricing' else 'studio' end as category,
      case s.key when 'address' then 'Studio address' when 'hours' then 'Opening hours'
        when 'phone' then 'Studio phone number' when 'whatsapp' then 'WhatsApp contact'
        when 'email' then 'Studio email' when 'price_small' then 'Small tattoo pricing'
        when 'price_medium' then 'Medium tattoo pricing' when 'price_large' then 'Large tattoo pricing'
        when 'price_xl' then 'Extra large tattoo pricing' when 'note' then 'Studio visit information' end as title,
      case s.key when 'address' then 'Studio location and directions: '||coalesce(nullif(btrim(s.value),''),'')
        when 'hours' then 'Studio opening hours: '||coalesce(nullif(btrim(s.value),''),'')
        when 'phone' then 'Call the studio: '||coalesce(nullif(btrim(s.value),''),'')
        when 'whatsapp' then 'Message the studio on WhatsApp: '||coalesce(nullif(btrim(s.value),''),'')
        when 'email' then 'Email the studio: '||coalesce(nullif(btrim(s.value),''),'')
        when 'price_small' then 'Small tattoo, up to 5 cm. Current price: '||coalesce(nullif(btrim(s.value),''),'$200')
        when 'price_medium' then 'Medium tattoo, 5–12 cm. Current price: '||coalesce(nullif(btrim(s.value),''),'$350')
        when 'price_large' then 'Large tattoo, 12–25 cm. Current price: '||coalesce(nullif(btrim(s.value),''),'$500')
        when 'price_xl' then 'Extra large tattoo, sleeve or back. Current price: '||coalesce(nullif(btrim(s.value),''),'$800–$1,000')
        when 'note' then coalesce(nullif(btrim(s.value),''),'') end as description,
      case when s.key like 'price_%' then '#sizes' else '#visit' end as target,
      case s.key when 'address' then 'address location directions find visit where'
        when 'hours' then 'hours opening open closing schedule operating time when'
        when 'phone' then 'phone call telephone contact number'
        when 'whatsapp' then 'whatsapp message chat contact'
        when 'email' then 'email mail contact'
        when 'price_small' then 'small price cost pricing fee rates 5 cm'
        when 'price_medium' then 'medium price cost pricing fee rates 5 12 cm'
        when 'price_large' then 'large price cost pricing fee rates 12 25 cm'
        when 'price_xl' then 'extra large xl sleeve back price cost pricing fee rates'
        when 'note' then 'visit information studio note instructions' end as search_terms
    from public.site_settings s
    where s.key in ('address','hours','phone','whatsapp','email','price_small','price_medium','price_large','price_xl','note')
      and (s.key not like 'price_%' or nullif(btrim(s.value),'') is not null or s.key in ('price_small','price_medium','price_large','price_xl'))
      and (s.key<>'note' or nullif(btrim(s.value),'') is not null)
  ),
  all_content as (
    select d.id,d.category,d.title,d.description,d.target,d.search_terms,d.search_vector
    from public.public_search_documents d where d.is_active
    union all
    select s.id,s.category,s.title,s.description,s.target,s.search_terms,
      to_tsvector('simple',concat_ws(' ',s.title,s.description,s.search_terms))
    from settings_content s where nullif(btrim(s.description),'') is not null
  ),
  scored as (
    select c.id,c.category,c.title,c.description,c.target,
      case when lower(c.title)=lower(v_query) then 1.0
        when lower(c.title) like '%'||lower(v_query)||'%' then 0.96
        when c.search_vector @@ websearch_to_tsquery('simple',v_query) then 0.88
        else greatest(extensions.similarity(lower(c.title),lower(v_query)),
          extensions.similarity(lower(c.search_terms),lower(v_query))) end::real as relevance
    from all_content c
    where c.search_vector @@ websearch_to_tsquery('simple',v_query)
      or lower(concat_ws(' ',c.title,c.description,c.search_terms)) like '%'||lower(v_query)||'%'
      or not exists (
        select 1 from regexp_split_to_table(v_query,'\\s+') token
        where char_length(token)>=3
          and lower(concat_ws(' ',c.title,c.description,c.search_terms)) not like '%'||lower(token)||'%'
          and extensions.similarity(lower(c.title),lower(token))<0.24
          and extensions.similarity(lower(c.search_terms),lower(token))<0.24
      )
  )
  select s.id,s.category,s.title,s.description,s.target,s.relevance
  from scored s where s.relevance>=0.15
  order by s.relevance desc,s.title asc
  limit least(greatest(coalesce(p_limit,10),1),20);
end;
$$;

revoke all on function public.search_public_content(text,integer) from public;
grant execute on function public.search_public_content(text,integer) to anon,authenticated;
