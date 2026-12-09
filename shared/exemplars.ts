// Example build_diagram specs that show what a showcase mydraw diagram is made of (pure;
// tests/exemplars.test.ts). Claude gets the best-matching one in the Ask Claude system prompt and
// all of them from the get_examples tool. Each one is verified to build with no design issues
// (smoke-free check: tests normalize them; scripts/check-exemplars is manual, see docs/notes/ask-claude.md).
// Keep them small: they teach the shape of a good spec, not a whole system.

export interface Exemplar {
  id: string;
  /** The diagram type it shows (shared/diagramTypes.ts). */
  type: DiagramType;
  title: string;
  /** Words that make this example the relevant one. */
  match: RegExp;
  /** What the example demonstrates. */
  teaches: string;
  spec: Record<string, unknown>;
  /** The style family it shows (design guide "Feel"); none = the showcase default. */
  feel?: Feel;
}

import { classifyFeel, classifyRequest, type DiagramType, type Feel } from "./diagramTypes";

/** One example per diagram type other than architecture / network. */
const TYPE_EXEMPLARS: readonly Exemplar[] = [
  {
    id: "decision",
    type: "flowchart",
    title: "Decision flowchart (refund)",
    match: /\b(decision|flow ?chart|if|approve)\b/i,
    teaches: "type flowchart: Start/End ovals and '?' decisions as diamonds come from the type, yes/no labels on the branches, one accent colour, no legend or icons",
    spec: {
      type: "flowchart",
      title: "Refund request",
      subtitle: "Support policy",
      nodes: [
        { id: "start", label: "Start" },
        { id: "recv", label: "Customer asks for a refund" },
        { id: "days", label: "Within 30 days?" },
        { id: "used", label: "Item unused?" },
        { id: "full", label: "Full refund" },
        { id: "credit", label: "Store credit" },
        { id: "deny", label: "Explain policy" },
        { id: "end", label: "End" },
      ],
      edges: [
        { from: "start", to: "recv" },
        { from: "recv", to: "days" },
        { from: "days", to: "used", label: "yes" },
        { from: "days", to: "deny", label: "no" },
        { from: "used", to: "full", label: "yes" },
        { from: "used", to: "credit", label: "no" },
        { from: "full", to: "end" },
        { from: "credit", to: "end" },
        { from: "deny", to: "end" },
      ],
    },
  },
  {
    id: "lanes",
    type: "process",
    title: "Approval process (swimlanes)",
    match: /\b(swim ?lanes?|process|approval|hand-?off)\b/i,
    teaches: "type process: one lane per actor (`lanes` + node `lane`), steps left to right, a decision diamond, hand-offs crossing lanes",
    spec: {
      type: "process",
      title: "Purchase approval",
      lanes: { title: "Purchasing", lanes: [{ id: "emp", label: "Employee" }, { id: "mgr", label: "Manager" }, { id: "fin", label: "Finance" }] },
      nodes: [
        { id: "req", label: "Submit request", lane: "emp" },
        { id: "review", label: "Review", lane: "mgr" },
        { id: "ok", label: "Over budget?", lane: "mgr" },
        { id: "cfo", label: "CFO sign-off", lane: "fin" },
        { id: "po", label: "Issue PO", lane: "fin" },
        { id: "notify", label: "Get notified", lane: "emp" },
      ],
      edges: [
        { from: "req", to: "review" },
        { from: "review", to: "ok" },
        { from: "ok", to: "cfo", label: "yes" },
        { from: "ok", to: "po", label: "no" },
        { from: "cfo", to: "po" },
        { from: "po", to: "notify" },
      ],
    },
  },
  {
    id: "orgchart",
    type: "hierarchy",
    title: "Org chart",
    match: /\b(org|reports?|team|hierarchy)\b/i,
    teaches: "type hierarchy: arrows from manager to report, the top strongest (colour by level), role or name in the subtitle, no icons or legend",
    spec: {
      type: "hierarchy",
      title: "Engineering",
      subtitle: "Reporting lines, Q3",
      nodes: [
        { id: "cto", label: "Dana Lee", subtitle: "CTO" },
        { id: "plat", label: "Sam Ortiz", subtitle: "Head of Platform" },
        { id: "prod", label: "Priya Nair", subtitle: "Head of Product Eng" },
        { id: "sre", label: "SRE team", subtitle: "4 people" },
        { id: "infra", label: "Infra team", subtitle: "3 people" },
        { id: "web", label: "Web team", subtitle: "6 people" },
        { id: "mobile", label: "Mobile team", subtitle: "4 people" },
      ],
      edges: [
        { from: "cto", to: "plat" },
        { from: "cto", to: "prod" },
        { from: "plat", to: "sre" },
        { from: "plat", to: "infra" },
        { from: "prod", to: "web" },
        { from: "prod", to: "mobile" },
      ],
    },
  },
  {
    id: "mindmap",
    type: "mindmap",
    title: "Mind map",
    match: /\b(mind ?map|brainstorm|ideas)\b/i,
    teaches: "type mindmap: the FIRST node is the centre, edges from parent to child, 3-6 topics with 2-4 short sub-points each (2-4 words per node), branch colours and curves come from the type",
    spec: {
      type: "mindmap",
      title: "Launch plan",
      nodes: [
        { id: "c", label: "Product launch" },
        { id: "mk", label: "Marketing" },
        { id: "mk1", label: "Blog post" },
        { id: "mk2", label: "Newsletter" },
        { id: "pr", label: "Product" },
        { id: "pr1", label: "Feature freeze" },
        { id: "pr2", label: "Beta feedback" },
        { id: "sp", label: "Support" },
        { id: "sp1", label: "FAQ" },
        { id: "sp2", label: "Status page" },
        { id: "sa", label: "Sales" },
        { id: "sa1", label: "Pricing page" },
      ],
      edges: [
        { from: "c", to: "mk" },
        { from: "mk", to: "mk1" },
        { from: "mk", to: "mk2" },
        { from: "c", to: "pr" },
        { from: "pr", to: "pr1" },
        { from: "pr", to: "pr2" },
        { from: "c", to: "sp" },
        { from: "sp", to: "sp1" },
        { from: "sp", to: "sp2" },
        { from: "c", to: "sa" },
        { from: "sa", to: "sa1" },
      ],
    },
  },
  {
    id: "sequence",
    type: "sequence",
    title: "Sequence (OAuth code flow)",
    match: /\b(sequence|oauth|handshake|request|calls?)\b/i,
    teaches: "type sequence: nodes = participants left to right, edges = messages in time order, reply: true for answers, short message labels",
    spec: {
      type: "sequence",
      title: "OAuth authorization code flow",
      nodes: [
        { id: "user", label: "User" },
        { id: "app", label: "Web app" },
        { id: "idp", label: "Identity provider" },
        { id: "api", label: "API" },
      ],
      edges: [
        { from: "user", to: "app", label: "Sign in" },
        { from: "app", to: "idp", label: "Redirect /authorize" },
        { from: "idp", to: "user", label: "Login page" },
        { from: "user", to: "idp", label: "Credentials" },
        { from: "idp", to: "app", label: "Code", reply: true },
        { from: "app", to: "idp", label: "Exchange code" },
        { from: "idp", to: "app", label: "Tokens", reply: true },
        { from: "app", to: "api", label: "GET /me + token" },
        { from: "api", to: "app", label: "Profile", reply: true },
      ],
    },
  },
  {
    id: "state",
    type: "state",
    title: "State machine (order)",
    match: /\b(state|status|transitions?|lifecycle)\b/i,
    teaches: "type state: shape start / end markers, states as boxes, transitions labelled with the event, a self-loop for 'stays in state'",
    spec: {
      type: "state",
      title: "Order states",
      nodes: [
        { id: "s", shape: "start" },
        { id: "new", label: "New" },
        { id: "paid", label: "Paid" },
        { id: "shipped", label: "Shipped" },
        { id: "done", label: "Delivered" },
        { id: "cancel", label: "Cancelled" },
        { id: "e", shape: "end" },
      ],
      edges: [
        { from: "s", to: "new" },
        { from: "new", to: "paid", label: "payment ok" },
        { from: "new", to: "new", label: "retry payment" },
        { from: "new", to: "cancel", label: "timeout" },
        { from: "paid", to: "shipped", label: "dispatched" },
        { from: "paid", to: "cancel", label: "refund" },
        { from: "shipped", to: "done", label: "signed for" },
        { from: "done", to: "e" },
        { from: "cancel", to: "e" },
      ],
    },
  },
  {
    id: "erd",
    type: "erd",
    title: "Data model",
    match: /\b(erd|schema|tables?|entities|data ?model)\b/i,
    teaches: "type erd: one node per table with `fields` (PK / FK marked), edges from the 'one' side with cardinality, no edge labels needed",
    spec: {
      type: "erd",
      title: "Shop schema",
      nodes: [
        { id: "users", label: "users", fields: ["id PK", "email", "created_at"] },
        { id: "orders", label: "orders", fields: ["id PK", "user_id FK", "status", "total"] },
        { id: "items", label: "order_items", fields: ["order_id FK", "product_id FK", "qty"] },
        { id: "products", label: "products", fields: ["id PK", "name", "price"] },
      ],
      edges: [
        { from: "users", to: "orders", cardinality: "1-n" },
        { from: "orders", to: "items", cardinality: "1-n" },
        { from: "products", to: "items", cardinality: "1-n" },
      ],
    },
  },
  {
    id: "timeline",
    type: "timeline",
    title: "Roadmap timeline",
    match: /\b(timeline|roadmap|milestones?|history)\b/i,
    teaches: "type timeline: events in order (data.date sorts them), short label + date as subtitle, zones as phases, no edges needed",
    spec: {
      type: "timeline",
      title: "2025 roadmap",
      zones: [
        { id: "h1", label: "H1: foundations" },
        { id: "h2", label: "H2: growth" },
      ],
      nodes: [
        { id: "a", label: "New billing", subtitle: "Feb", zone: "h1", data: { date: "2025-02" } },
        { id: "b", label: "SSO", subtitle: "Apr", zone: "h1", data: { date: "2025-04" } },
        { id: "c", label: "Mobile beta", subtitle: "Jun", zone: "h1", data: { date: "2025-06" } },
        { id: "d", label: "EU region", subtitle: "Aug", zone: "h2", data: { date: "2025-08" } },
        { id: "e", label: "Marketplace", subtitle: "Oct", zone: "h2", data: { date: "2025-10" } },
        { id: "f", label: "v3 launch", subtitle: "Dec", zone: "h2", emphasis: "primary", data: { date: "2025-12" } },
      ],
    },
  },
  {
    id: "cycle",
    type: "cycle",
    title: "Cycle",
    match: /\b(cycle|loop|flywheel)\b/i,
    teaches: "type cycle: steps in order with an edge from each to the next and the last back to the first",
    spec: {
      type: "cycle",
      title: "Release cycle",
      nodes: [
        { id: "plan", label: "Plan" },
        { id: "build", label: "Build" },
        { id: "test", label: "Test" },
        { id: "release", label: "Release" },
        { id: "learn", label: "Measure & learn" },
      ],
      edges: [
        { from: "plan", to: "build" },
        { from: "build", to: "test" },
        { from: "test", to: "release" },
        { from: "release", to: "learn" },
        { from: "learn", to: "plan" },
      ],
    },
  },
  {
    id: "hub",
    type: "hub",
    title: "Hub and spokes",
    match: /\b(hub|integrations?|ecosystem|stakeholders?)\b/i,
    teaches: "type hub: the centre has the most edges, one edge per spoke, edge labels only where they add meaning",
    spec: {
      type: "hub",
      title: "CRM integrations",
      nodes: [
        { id: "crm", label: "CRM" },
        { id: "mail", label: "Email" },
        { id: "cal", label: "Calendar" },
        { id: "bill", label: "Billing" },
        { id: "chat", label: "Chat" },
        { id: "bi", label: "BI dashboards" },
        { id: "web", label: "Website forms" },
      ],
      edges: [
        { from: "crm", to: "mail", label: "sync" },
        { from: "crm", to: "cal" },
        { from: "bill", to: "crm", label: "invoices" },
        { from: "crm", to: "chat" },
        { from: "crm", to: "bi" },
        { from: "web", to: "crm", label: "leads" },
      ],
    },
  },
  {
    id: "concept",
    type: "concept",
    title: "Concept map",
    match: /\b(concept|relate|knowledge)\b/i,
    teaches: "type concept: nodes are ideas, every edge has a short verb label (the relationship), no fixed direction",
    spec: {
      type: "concept",
      title: "Photosynthesis",
      nodes: [
        { id: "plant", label: "Plant" },
        { id: "light", label: "Sunlight" },
        { id: "co2", label: "CO2" },
        { id: "water", label: "Water" },
        { id: "chl", label: "Chlorophyll" },
        { id: "glu", label: "Glucose" },
        { id: "o2", label: "Oxygen" },
      ],
      edges: [
        { from: "plant", to: "chl", label: "contains" },
        { from: "chl", to: "light", label: "absorbs" },
        { from: "plant", to: "co2", label: "takes in" },
        { from: "plant", to: "water", label: "draws up" },
        { from: "plant", to: "glu", label: "makes" },
        { from: "plant", to: "o2", label: "releases" },
      ],
    },
  },
];

export const EXEMPLARS: readonly Exemplar[] = [
  {
    id: "flow",
    type: "architecture",
    title: "Simple flow (login)",
    match: /\b(flow|login|sign[- ]?in|steps?|checkout)\b/i,
    teaches: "a small diagram still gets a title block, shapes by meaning, roles, numbered steps and a primary path",
    spec: {
      title: "Sign-in flow",
      subtitle: "How a user gets a session",
      direction: "right",
      nodes: [
        { id: "user", label: "User", shape: "actor" },
        { id: "app", label: "Web app", emphasis: "primary" },
        { id: "idp", label: "Identity provider", role: "security" },
        { id: "sessions", label: "Sessions", shape: "cylinder" },
      ],
      edges: [
        { from: "user", to: "app", label: "credentials", step: 1, weight: "primary" },
        { from: "app", to: "idp", label: "OIDC", step: 2, weight: "primary" },
        { from: "app", to: "sessions", step: 3, weight: "primary" },
      ],
      steps: ["User signs in on the web app", "The app verifies the user with the identity provider", "The app stores the session"],
    },
  },
  {
    id: "network",
    type: "network",
    title: "Home / office network",
    match: /\b(homelab|home ?lab|network|lan|vlans?|firewall|router|switch(es)?|wi-?fi|access points?|opnsense|pfsense|unifi|proxmox|nas|office)\b/i,
    teaches: "top-down network: WAN -> firewall -> switch trunk, one zone per VLAN, the switch feeding VLANs with unlabelled arrows (drawn as one trunk), DNS / monitoring as dotted secondary arrows that don't bend the layout",
    spec: {
      title: "Home network",
      subtitle: "WAN -> firewall -> core switch · two VLANs",
      direction: "down",
      nodes: [
        { id: "isp", label: "ISP", shape: "cloud", role: "external" },
        { id: "fw", label: "Firewall", icon: "pfSense", role: "security", emphasis: "primary" },
        { id: "sw", label: "Core switch", role: "edge", emphasis: "primary" },
        { id: "ap", label: "Wi-Fi AP", role: "edge" },
        { id: "nas", label: "NAS", zone: "servers", role: "storage" },
        { id: "docker", label: "Docker host", zone: "servers", role: "compute", subtitle: "Pi-hole · Plex" },
        { id: "laptops", label: "Laptops", zone: "clients", role: "entry" },
        { id: "phones", label: "Phones", zone: "clients", role: "entry" },
      ],
      zones: [
        { id: "servers", label: "Servers VLAN 20", kind: "network" },
        { id: "clients", label: "Clients VLAN 30", kind: "network" },
      ],
      edges: [
        { from: "isp", to: "fw", kind: "Ethernet", weight: "primary", label: "WAN" },
        { from: "fw", to: "sw", kind: "Ethernet", weight: "primary" },
        { from: "sw", to: "servers", kind: "Ethernet" },
        { from: "sw", to: "ap", kind: "Ethernet" },
        { from: "ap", to: "clients", kind: "Wi-Fi" },
        { from: "docker", to: "nas", kind: "NFS" },
        { from: "clients", to: "docker", kind: "DNS", weight: "secondary" },
      ],
      kinds: { "Wi-Fi": { style: "dashed" }, DNS: { style: "dotted" }, NFS: { color: "green-700" } },
    },
  },
  {
    id: "events",
    type: "architecture",
    title: "Event-driven services",
    match: /\b(event[- ]?driven|events? bus|kafka|pub\/?sub|publish(es)?|consumers?|subscribers?|topics?|sns|eventbridge|rabbitmq|nats)\b/i,
    teaches: "a producer -> topic -> consumers fan-out (left to right), each consumer with its own store beside it, async arrows dashed with open heads, external services muted on the right",
    spec: {
      title: "Order events",
      subtitle: "OrderPlaced on Kafka · each service owns its data",
      direction: "right",
      nodes: [
        { id: "api", label: "Orders API", role: "service", emphasis: "primary" },
        { id: "topic", label: "orders topic", icon: "Apache Kafka", role: "queue", emphasis: "primary" },
        { id: "pay", label: "Payments", zone: "consumers", role: "service" },
        { id: "inv", label: "Inventory", zone: "consumers", role: "service" },
        { id: "ship", label: "Shipping", zone: "consumers", role: "service" },
        { id: "paydb", label: "payments db", shape: "cylinder", zone: "consumers" },
        { id: "invdb", label: "inventory db", shape: "cylinder", zone: "consumers" },
        { id: "shipdb", label: "shipping db", shape: "cylinder", zone: "consumers" },
        { id: "carrier", label: "Carrier API", role: "external" },
      ],
      zones: [{ id: "consumers", label: "Consumers", kind: "group" }],
      edges: [
        { from: "api", to: "topic", kind: "Publish", weight: "primary", label: "OrderPlaced" },
        { from: "topic", to: "pay", kind: "Consume" },
        { from: "topic", to: "inv", kind: "Consume" },
        { from: "topic", to: "ship", kind: "Consume" },
        { from: "pay", to: "paydb", kind: "Data" },
        { from: "inv", to: "invdb", kind: "Data" },
        { from: "ship", to: "shipdb", kind: "Data" },
        { from: "ship", to: "carrier", kind: "External", weight: "secondary" },
      ],
      kinds: { Consume: { style: "dashed", head: "triangle_outline" }, External: { style: "dotted" } },
    },
  },
  {
    id: "pipeline",
    type: "architecture",
    title: "Data pipeline (stages)",
    match: /\b(pipelines?|etl|elt|data ?lake|lakehouse|warehouse|analytics|ingest(ion)?|batch|streaming)\b/i,
    teaches: "one zone per stage along the flow (raw and curated data are separate stages, so the flow never leaves a zone and comes back), orchestration as a secondary kind",
    spec: {
      title: "Analytics pipeline",
      subtitle: "Ingest → raw → process → curated → serve",
      direction: "right",
      nodes: [
        { id: "events", label: "App events", shape: "actor" },
        { id: "stream", label: "Kinesis", icon: "Amazon Kinesis", zone: "ingest" },
        { id: "raw", label: "Raw bucket", icon: "Amazon S3", zone: "stage-raw" },
        { id: "etl", label: "Glue ETL", icon: "AWS Glue", zone: "process", emphasis: "primary" },
        { id: "curated", label: "Curated bucket", icon: "Amazon S3", zone: "stage-curated" },
        { id: "dwh", label: "Redshift", icon: "Amazon Redshift", zone: "serve" },
        { id: "bi", label: "Dashboards", zone: "serve" },
        { id: "sched", label: "Airflow" },
      ],
      zones: [
        { id: "ingest", label: "Ingest", kind: "tier" },
        { id: "stage-raw", label: "Raw zone", kind: "subnet-private" },
        { id: "process", label: "Processing", kind: "tier" },
        { id: "stage-curated", label: "Curated zone", kind: "subnet-private" },
        { id: "serve", label: "Serving", kind: "tier" },
      ],
      edges: [
        { from: "events", to: "stream", kind: "Data", weight: "primary" },
        { from: "stream", to: "raw", kind: "Data", weight: "primary" },
        { from: "raw", to: "etl", kind: "Data", weight: "primary" },
        { from: "etl", to: "curated", kind: "Data", weight: "primary" },
        { from: "curated", to: "dwh", kind: "Data", weight: "primary", label: "COPY" },
        { from: "dwh", to: "bi", kind: "Data" },
        { from: "sched", to: "process", kind: "Orchestration", weight: "secondary" },
      ],
      kinds: { Orchestration: { style: "dashed" } },
    },
  },
  {
    id: "web",
    type: "architecture",
    title: "Web application (3 tiers)",
    match: /\b(web ?app|website|3[- ]tier|three[- ]tier|frontend|backend|api|saas|shop|e-?commerce)\b/i,
    teaches: "icons for named products, zones by kind, arrow kinds with a legend, a secondary monitoring path",
    spec: {
      title: "Online shop",
      subtitle: "Production · request path from customers to data",
      direction: "right",
      nodes: [
        { id: "users", label: "Customers", shape: "actor" },
        { id: "cdn", label: "CDN", icon: "Amazon CloudFront" },
        { id: "lb", label: "Load balancer", icon: "nginx", zone: "app" },
        { id: "web", label: "Storefront", emphasis: "primary", zone: "app", subtitle: "3 replicas" },
        { id: "api", label: "Orders API", zone: "app" },
        { id: "queue", label: "Order events", icon: "Kafka", zone: "app" },
        { id: "db", label: "PostgreSQL", zone: "data" },
        { id: "cache", label: "Redis", zone: "data" },
        { id: "mon", label: "Grafana" },
      ],
      zones: [
        { id: "prod", label: "Production", kind: "network" },
        { id: "app", label: "App tier", kind: "tier", parent: "prod" },
        { id: "data", label: "Data tier", kind: "subnet-private", parent: "prod" },
      ],
      edges: [
        { from: "users", to: "cdn", kind: "Traffic", weight: "primary" },
        { from: "cdn", to: "lb", kind: "Traffic", weight: "primary" },
        { from: "lb", to: "web", kind: "Traffic", weight: "primary" },
        { from: "web", to: "api", kind: "Traffic", weight: "primary" },
        { from: "api", to: "db", kind: "Traffic", weight: "primary", label: "SQL" },
        { from: "api", to: "cache", kind: "Traffic" },
        { from: "api", to: "queue", kind: "Async" },
        { from: "mon", to: "prod", kind: "Monitoring", weight: "secondary" },
      ],
      kinds: { Async: { style: "dashed", head: "triangle_outline" } },
    },
  },
  {
    id: "aws",
    type: "architecture",
    title: "AWS multi-AZ",
    match: /\b(aws|amazon|ec2|rds|s3|vpc|lambda|sqs|cloudfront|route ?53|multi[- ]?az)\b/i,
    teaches: "AWS icons, VPC > AZ grid with subnets per tier, a spanning load balancer, replication as its own kind",
    spec: {
      title: "Web platform on AWS",
      subtitle: "us-east-1 · two availability zones",
      direction: "down",
      nodes: [
        { id: "users", label: "Users", shape: "actor" },
        { id: "r53", label: "Route 53", icon: "Amazon Route 53" },
        { id: "alb", label: "Application Load Balancer", icon: "Elastic Load Balancing", cell: "public/*" },
        { id: "web-a", label: "Web", icon: "Amazon EC2", cell: "app/a" },
        { id: "web-b", label: "Web", icon: "Amazon EC2", cell: "app/b" },
        { id: "db-a", label: "Primary", icon: "Amazon RDS", cell: "data/a", emphasis: "primary" },
        { id: "db-b", label: "Standby", icon: "Amazon RDS", cell: "data/b" },
      ],
      zones: [{ id: "vpc", label: "VPC 10.0.0.0/16", kind: "vpc" }],
      grid: {
        parent: "vpc",
        columns: [
          { id: "a", label: "us-east-1a" },
          { id: "b", label: "us-east-1b" },
        ],
        rows: [
          { id: "public", label: "Public subnet" },
          { id: "app", label: "App subnet" },
          { id: "data", label: "Data subnet" },
        ],
      },
      edges: [
        { from: "users", to: "r53", kind: "Traffic", weight: "primary" },
        { from: "r53", to: "alb", kind: "Traffic", weight: "primary" },
        { from: "alb", to: "web-a", kind: "Traffic", weight: "primary" },
        { from: "alb", to: "web-b", kind: "Traffic" },
        { from: "web-a", to: "db-a", kind: "Traffic", weight: "primary" },
        { from: "web-b", to: "db-a", kind: "Traffic" },
        { from: "db-a", to: "db-b", kind: "Replication", arrow: "both" },
      ],
      kinds: { Replication: { style: "dashed" } },
    },
  },
  {
    id: "kubernetes",
    type: "architecture",
    title: "Kubernetes service",
    match: /\b(k8s|kubernetes|cluster|pods?|deployments?|ingress|helm|namespace|eks|gke|aks)\b/i,
    teaches: "cluster > namespace zones, one node per Deployment with replicas in the subtitle (search_stencils for Kubernetes icons when the pack is installed), typography for a report look",
    spec: {
      title: "Payments on Kubernetes",
      subtitle: "namespace payments · prod cluster",
      direction: "right",
      typography: { title: "Merriweather Bold" },
      nodes: [
        { id: "client", label: "Mobile app", shape: "actor" },
        { id: "ing", label: "Ingress (nginx)", icon: "nginx", zone: "ns", role: "edge" },
        { id: "api", label: "payments-api", shape: "hexagon", role: "compute", zone: "ns", subtitle: "Deployment · 4 replicas", emphasis: "primary" },
        { id: "worker", label: "settlement-worker", shape: "hexagon", role: "compute", zone: "ns", subtitle: "Deployment · 2 replicas" },
        { id: "pg", label: "PostgreSQL", zone: "ns" },
        { id: "stripe", label: "Stripe", role: "external" },
      ],
      zones: [
        { id: "cluster", label: "prod cluster", kind: "cluster" },
        { id: "ns", label: "payments", kind: "namespace", parent: "cluster" },
      ],
      edges: [
        { from: "client", to: "ing", kind: "Traffic", weight: "primary", label: "HTTPS" },
        { from: "ing", to: "api", kind: "Traffic", weight: "primary" },
        { from: "api", to: "pg", kind: "Traffic", weight: "primary" },
        { from: "api", to: "worker", kind: "Async" },
        { from: "worker", to: "stripe", kind: "Third-party API" },
      ],
      kinds: { Async: { style: "dashed", head: "triangle_outline" }, "Third-party API": { style: "dotted" } },
    },
  },
  ...TYPE_EXEMPLARS,
  {
    id: "blueprint",
    type: "architecture",
    feel: "blueprint",
    title: "Cloud blueprint (formal docs)",
    match: /\b(blueprint|landing zone|reference architecture|formal)\b/i,
    teaches: "look blueprint: nested zones with kind + header icon, a gateway mounted on the VPC outline, icons with the caption on the right and a host subtitle, a grid of tiers x AZs, a thick primary path and coloured side-link kinds",
    spec: {
      title: "Billing platform — eu-west-1",
      subtitle: "Reference architecture",
      look: "blueprint",
      direction: "down",
      nodes: [
        { id: "users", label: "Customers", shape: "actor" },
        { id: "igw", label: "Internet gateway", icon: "Amazon VPC Internet Gateway", mount: { zone: "vpc", side: "top" } },
        { id: "alb", label: "ALB", subtitle: "billing.example.net", icon: "Application Load Balancer", labelPosition: "right", cell: "public/*" },
        { id: "api-a", label: "Billing API", icon: "Amazon Elastic Container Service", cell: "app/a" },
        { id: "api-b", label: "Billing API", icon: "Amazon Elastic Container Service", cell: "app/b" },
        { id: "db", label: "RDS primary", icon: "Amazon RDS", cell: "data/a" },
        { id: "db2", label: "RDS standby", icon: "Amazon RDS", cell: "data/b" },
      ],
      zones: [
        { id: "acct", label: "AWS account — billing-prod", kind: "cloud", icon: "AWS Cloud logo" },
        { id: "vpc", label: "VPC 10.8.0.0/16", kind: "vpc", parent: "acct", icon: "Virtual private cloud VPC" },
      ],
      grid: {
        parent: "vpc",
        rows: [
          { id: "public", label: "Public subnet", kind: "subnet-public" },
          { id: "app", label: "App subnet", kind: "subnet-private" },
          { id: "data", label: "Data subnet", kind: "subnet-private" },
        ],
        columns: [
          { id: "a", label: "AZ a", kind: "az" },
          { id: "b", label: "AZ b", kind: "az" },
        ],
      },
      edges: [
        { from: "users", to: "igw", weight: "primary" },
        { from: "igw", to: "alb", weight: "primary" },
        { from: "alb", to: "api-a", weight: "primary" },
        { from: "alb", to: "api-b", weight: "primary" },
        { from: "api-a", to: "db" },
        { from: "api-b", to: "db" },
        { from: "db", to: "db2", kind: "Replication" },
      ],
      kinds: { Replication: { color: "#1971c2", style: "dashed" } },
    },
  },
  {
    id: "netmap",
    type: "network",
    feel: "netmap",
    title: "Network map (WAN hub)",
    match: /\b(wan|mpls|sites?|branch|topology|circuits?)\b/i,
    teaches: "algorithm radial with zones: the core in the middle, one zone per site around it, carriers as clouds above; edge kinds per link type with the speed as label; leaves with name + address subtitles",
    spec: {
      type: "network",
      title: "Retail WAN",
      subtitle: "Core and three store regions",
      look: "professional",
      algorithm: "radial",
      routing: "straight",
      nodes: [
        { id: "core", label: "dc-core-1", subtitle: "172.16.0.1", icon: "Router", emphasis: "primary" },
        { id: "isp", label: "Carrier", shape: "cloud" },
        { id: "a-r", label: "alpha-edge", subtitle: "172.16.10.1", icon: "Router", zone: "alpha" },
        { id: "a-s", label: "alpha-sw", subtitle: "172.16.10.2", icon: "Switch", zone: "alpha" },
        { id: "b-r", label: "beta-edge", subtitle: "172.16.20.1", icon: "Router", zone: "beta" },
        { id: "b-s", label: "beta-sw", subtitle: "172.16.20.2", icon: "Switch", zone: "beta" },
        { id: "c-r", label: "gamma-edge", subtitle: "172.16.30.1", icon: "Router", zone: "gamma" },
        { id: "c-s", label: "gamma-sw", subtitle: "172.16.30.2", icon: "Switch", zone: "gamma" },
      ],
      zones: [
        { id: "alpha", label: "Region Alpha", color: "#e8a33d", fill: "#fff4dc" },
        { id: "beta", label: "Region Beta", color: "#3bb3a8", fill: "#e3f6f3" },
        { id: "gamma", label: "Region Gamma", color: "#7950f2", fill: "#f3f0ff" },
      ],
      edges: [
        { from: "isp", to: "core", kind: "Internet 10G", label: "10G", weight: "primary" },
        { from: "core", to: "a-r", kind: "MPLS", label: "500M" },
        { from: "core", to: "b-r", kind: "MPLS", label: "500M" },
        { from: "core", to: "c-r", kind: "MPLS", label: "500M" },
        { from: "a-r", to: "b-r", kind: "VPN backup" },
        { from: "a-r", to: "a-s", kind: "LAN" },
        { from: "b-r", to: "b-s", kind: "LAN" },
        { from: "c-r", to: "c-s", kind: "LAN" },
      ],
      kinds: {
        "Internet 10G": { color: "#7b1e1e", weight: "primary" },
        MPLS: { color: "#c2255c", weight: "primary" },
        "VPN backup": { color: "#e8590c", style: "dashed" },
        LAN: { color: "#1c4fd8" },
      },
    },
  },
  {
    id: "whiteboard",
    type: "architecture",
    feel: "whiteboard",
    title: "Engineer's whiteboard",
    match: /\b(whiteboard|working|badges?|draw\.?io|internal)\b/i,
    teaches: "look whiteboard (grid paper, mono text, pastel groups, title card, curved dotted side links): icon rows with labelPosition right inside groups, tech badges for each service's stack, secondary edges for config/secrets",
    spec: {
      title: "PARCEL TRACKER",
      subtitle: "working diagram",
      look: "whiteboard",
      nodes: [
        { id: "spa", label: "web", subtitle: "tracking page", icon: "React", labelPosition: "right", zone: "front" },
        { id: "mobile", label: "mobile", subtitle: "courier app", icon: "Flutter", labelPosition: "right", zone: "front" },
        { id: "api", label: "Tracking API", icon: "Azure App Service", labelPosition: "right", zone: "back", badges: [{ kind: "icon", stencil: "Dashboard Icons:go", position: "top-right" }] },
        { id: "events", label: "Event consumer", icon: "Azure Functions", labelPosition: "right", zone: "back", badges: [{ kind: "icon", stencil: "Dashboard Icons:python", position: "top-right" }] },
        { id: "hub", label: "Event Hubs", icon: "Azure Event Hub" },
        { id: "db", label: "PostgreSQL", icon: "PostgreSQL" },
        { id: "kv", label: "Key Vault", icon: "Azure Keyvault" },
      ],
      zones: [
        { id: "front", label: "Clients" },
        { id: "back", label: "Container Apps env" },
      ],
      edges: [
        { from: "front", to: "api", weight: "primary" },
        { from: "api", to: "db", weight: "primary" },
        { from: "hub", to: "events" },
        { from: "events", to: "db" },
        { from: "api", to: "kv", kind: "Secrets", weight: "secondary" },
        { from: "events", to: "kv", kind: "Secrets", weight: "secondary" },
      ],
      kinds: { Secrets: { color: "#e03131" } },
    },
  },
  {
    id: "handdrawn",
    type: "sequence",
    feel: "handdrawn",
    title: "Hand-drawn interaction flow",
    match: /\b(payloads?|carries|sketch|hand-?drawn|explainer|workshop)\b/i,
    teaches: "type sequence in look sketch with thin lifelines (lifelines column only when asked for tall service columns), an actor head, short message labels and the payload as an edge note (drawn with a brace), replies dashed",
    spec: {
      type: "sequence",
      title: "Placing an order",
      subtitle: "What each call carries",
      look: "sketch",
      nodes: [
        { id: "shopper", label: "Shopper", shape: "actor" },
        { id: "shop", label: "Shop front", fill: "#e5dbff" },
        { id: "orders", label: "Orders", fill: "#ffdeeb" },
        { id: "stock", label: "Stock", fill: "#d3f9d8" },
      ],
      edges: [
        { from: "shopper", to: "shop", label: "checkout", note: "cart=3 items\ncard=•••• 4242" },
        { from: "shop", to: "orders", label: "create order", note: "items=[a, b, c]" },
        { from: "orders", to: "stock", label: "reserve" },
        { from: "stock", to: "orders", reply: true, note: "a ok\nb ok\nc backorder" },
        { from: "orders", to: "shop", label: "order 5531", reply: true },
        { from: "shop", to: "shopper", label: "confirmation", reply: true },
      ],
    },
  },
  {
    id: "c4",
    type: "architecture",
    feel: "c4",
    title: "C4 container view",
    match: /\b(c4|containers?|context|components?)\b/i,
    teaches: "look c4: person / system / container / database / external elements with c4 + tech + a one-line description, a system boundary zone, arrow labels 'what [protocol]', no icons",
    spec: {
      title: "Library app — containers",
      subtitle: "C4 level 2",
      look: "c4",
      direction: "down",
      nodes: [
        { id: "member", label: "Member", c4: "person", subtitle: "Borrows and returns books" },
        { id: "web", label: "Web app", c4: "container", tech: "React", subtitle: "Search and loans in the browser", zone: "sys" },
        { id: "api", label: "Loans API", c4: "container", tech: "Kotlin, Ktor", subtitle: "Loans, holds and fines", zone: "sys" },
        { id: "db", label: "Loans DB", c4: "database", tech: "PostgreSQL", subtitle: "Members, copies, loans", zone: "sys" },
        { id: "mail", label: "Mail service", c4: "external", subtitle: "Sends due-date reminders" },
      ],
      zones: [{ id: "sys", label: "Library system", c4: "system" }],
      edges: [
        { from: "member", to: "web", label: "Uses [HTTPS]", weight: "primary" },
        { from: "web", to: "api", label: "Calls [JSON/HTTPS]", weight: "primary" },
        { from: "api", to: "db", label: "Reads and writes [JDBC]", weight: "primary" },
        { from: "api", to: "mail", label: "Sends reminders [SMTP]" },
      ],
    },
  },
  {
    id: "dark",
    type: "architecture",
    feel: "dark",
    title: "Dark / neon platform",
    match: /\b(dark|neon|glow)\b/i,
    teaches: "look dark: dark rounded panel, neon zone outlines, light text, the main path weight primary (it glows), icons as usual",
    spec: {
      title: "Streaming platform",
      subtitle: "Ingest to dashboards",
      look: "dark",
      direction: "right",
      nodes: [
        { id: "devices", label: "Devices", shape: "actor" },
        { id: "gw", label: "Ingest gateway", icon: "nginx", zone: "edge" },
        { id: "kafka", label: "Kafka", icon: "Apache Kafka", zone: "core" },
        { id: "proc", label: "Stream jobs", icon: "Apache Flink", zone: "core" },
        { id: "tsdb", label: "Time series", icon: "InfluxDB", zone: "data" },
        { id: "dash", label: "Dashboards", icon: "Grafana", zone: "data" },
      ],
      zones: [
        { id: "edge", label: "Edge" },
        { id: "core", label: "Processing" },
        { id: "data", label: "Serving" },
      ],
      edges: [
        { from: "devices", to: "gw", weight: "primary" },
        { from: "gw", to: "kafka", weight: "primary" },
        { from: "kafka", to: "proc", weight: "primary" },
        { from: "proc", to: "tsdb", weight: "primary" },
        { from: "tsdb", to: "dash" },
      ],
    },
  },
];

/**
 * The example for a diagram type: architecture and network ones by the request's words (AWS,
 * Kubernetes, events, ...), the others one per type. Null when nothing fits (better no example than
 * one of the wrong kind: every diagram would come out looking like it).
 */
export function exemplarForType(type: DiagramType, text: string): Exemplar | null {
  // A feel the words ask for (whiteboard, WAN, sketch, formal docs) picks that family's example of the type.
  const feel = classifyFeel(text)?.feel;
  const styled = feel ? FEEL_EXEMPLARS.find((e) => e.feel === feel && e.type === type) : undefined;
  if (styled) return styled;
  const ofType = EXEMPLARS.filter((e) => e.type === type && !e.feel);
  if (type === "architecture" || type === "network") {
    return ofType.find((e) => e.id !== "flow" && e.match.test(text)) ?? ofType.find((e) => e.match.test(text)) ?? (type === "network" ? (ofType[0] ?? null) : null);
  }
  return ofType[0] ?? null;
}

/** The example that fits a request best: by the diagram type its words point at (classifyRequest). */
export function exemplarFor(text: string): Exemplar | null {
  const guess = classifyRequest(text);
  return guess ? exemplarForType(guess.type, text) : null;
}

/** One example per style family (design guide "Feel"); chosen when a request's words ask for that feel. */
export const FEEL_EXEMPLARS: readonly Exemplar[] = EXEMPLARS.filter((e) => e.feel);

/** One example as prompt text: what it teaches and its spec as compact JSON. */
export function exemplarText(e: Exemplar): string {
  return `Example build_diagram spec for a ${e.type} diagram ("${e.title}": ${e.teaches}). Adapt its style, not its content:\n${JSON.stringify(e.spec)}`;
}
