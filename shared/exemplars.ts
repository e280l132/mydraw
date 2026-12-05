// Example build_diagram specs that show what a showcase mydraw diagram is made of (pure;
// tests/exemplars.test.ts). Claude gets the best-matching one in the Ask Claude system prompt and
// all of them from the get_examples tool. Each one is verified to build with no design issues
// (smoke-free check: tests normalize them; scripts/check-exemplars is manual, see docs/notes/ask-claude.md).
// Keep them small: they teach the shape of a good spec, not a whole system.

export interface Exemplar {
  id: string;
  title: string;
  /** Words that make this example the relevant one. */
  match: RegExp;
  /** What the example demonstrates. */
  teaches: string;
  spec: Record<string, unknown>;
}

export const EXEMPLARS: readonly Exemplar[] = [
  {
    id: "flow",
    title: "Simple flow (login)",
    match: /\b(flow|login|sign[- ]?in|process|steps?|sequence|pipeline|workflow|checkout)\b/i,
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
];

/** The example that fits a request best (by its words), else the 3-tier web app. */
export function exemplarFor(text: string): Exemplar {
  const byId = (id: string) => EXEMPLARS.find((e) => e.id === id)!;
  return EXEMPLARS.find((e) => e.id !== "flow" && e.match.test(text)) ?? (byId("flow").match.test(text) ? byId("flow") : byId("web"));
}

/** One example as prompt text: what it teaches and its spec as compact JSON. */
export function exemplarText(e: Exemplar): string {
  return `Example of a showcase build_diagram spec ("${e.title}": ${e.teaches}). Adapt its style, not its content:\n${JSON.stringify(e.spec)}`;
}
