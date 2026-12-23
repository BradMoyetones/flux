export interface WorkflowMetadata {
  last_execution?: string;
  total_executions: number;
}

export interface XYPosition {
  x: number;
  y: number;
}

export interface Node {
  id: string;
  name: string;
  type: string;
  label: string;
  config: any;
  /** Reintentos y qué hacer si falla. Se describen en `NodeSpec.settings`. */
  settings?: Record<string, unknown>;
  position?: XYPosition;
  /** La de su tipo con la que se guardó (`NodeSpec.version`). Uno recién añadido puede no traerla. */
  version?: number;
}

export interface Edge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  /** Por qué lado sale y entra la línea, si se eligió a mano: `top`, `right`, `bottom` o `left`. */
  fromSide?: string | null;
  toSide?: string | null;
}

/** Un dato que el flujo pide al empezar. Los nodos lo leen con `{{input.clave}}`. */
export interface FlowInput {
  key: string;
  type: 'text' | 'number' | 'toggle';
  /** Lo que vale si quien lanza el flujo no da otro. Puede llevar expresiones. */
  default?: unknown;
}

/** Los valores que da quien lanza un flujo, por la clave de cada dato. */
export type Given = Record<string, unknown>;

/** Qué pasa al lanzar un flujo que ya está en marcha: no se lanza, espera su turno o corren a la vez. */
export type Overlap = 'skip' | 'queue' | 'parallel';

/** Una nota o un grupo del lienzo. No se ejecutan: son para quien lee el flujo. */
export interface CanvasNote {
  id: string;
  kind: 'note' | 'group';
  /** El texto de la nota o el nombre del grupo. */
  text: string;
  color: string;
  position: XYPosition;
  width: number;
  height: number;
}

export interface Workflow {
  /** El formato del flujo. Solo viene al leerlo. */
  schemaVersion?: number;
  id: string;
  name: string;
  description?: string;
  path?: string;
  metadata?: WorkflowMetadata;
  inputs?: FlowInput[];
  overlap?: Overlap;
  nodes: Node[];
  edges: Edge[];
  notes?: CanvasNote[];
}

/** Un flujo que se puede elegir para ejecutarlo desde otro. */
export interface WorkflowChoice {
  id: string;
  name: string;
  path: string;
  /** Lo que pide al empezar. */
  inputs: FlowInput[];
}

/** Un flujo leído del disco. `problems` describe lo que estaba dañado y no se pudo abrir. */
export interface OpenedWorkflow extends Workflow {
  problems: string[];
}

export interface NodeFieldChoice {
  value: string;
  label: string;
}

export type NodeFieldKind =
  | { kind: 'text'; multiline: boolean }
  | { kind: 'secret' }
  | { kind: 'json' }
  | { kind: 'code'; multiline: boolean }
  | { kind: 'number'; min: number }
  | { kind: 'dateTime' }
  | { kind: 'toggle' }
  | { kind: 'select'; options: NodeFieldChoice[]; retired: NodeFieldChoice[]; /** También vale otro valor, escrito a mano. */ open: boolean }
  | { kind: 'keyValue'; files: boolean }
  /** Los datos de entrada del flujo elegido en el campo `workflow`. Se guardan como `keyValue`. */
  | { kind: 'workflowInputs'; workflow: string }
  | { kind: 'cases' }
  | { kind: 'shape' }
  | { kind: 'custom'; component: string }
  | { kind: 'hidden' };

/** Una fila de un campo `cases`. El `id` no cambia al editarla: de él cuelgan las conexiones. */
export interface CaseRow {
  id: string;
  value: string;
}

/** Una fila de un campo `shape`: un dato que devuelve el nodo. `list` es una lista de textos. */
export interface ShapeRow {
  key: string;
  type: 'text' | 'number' | 'toggle' | 'list';
  /** Qué es, para quien tiene que rellenarlo. */
  help: string;
}

/** Una fila de un campo `keyValue`. */
export interface KeyValueRow {
  key: string;
  value: string;
  enabled: boolean;
  /** `value` es la ruta de un archivo. */
  file?: boolean;
  /** Una nota para quien lo edita: no se usa al ejecutar. */
  description?: string;
}

export type NodeField = NodeFieldKind & {
  key: string;
  label: string;
  default: unknown;
  required: boolean;
  help: string | null;
  placeholder: string | null;
  /** El placeholder es un ejemplo: se muestra como «p. ej. …». */
  example: boolean;
  /** Rutas del equipo: se ofrece elegirlas. `files`, varias, una por línea. */
  browse: 'file' | 'files' | 'folder' | null;
  /** El lenguaje de un texto de varias líneas que se edita como código. */
  lang: string | null;
  /** Valores habituales que se ofrecen al escribir. */
  suggestions: string[];
  /** Este campo abre una pestaña con este título. Los de antes de la primera van encima de todas. */
  tab: string | null;
  /** Este campo abre un grupo con este título. */
  section: string | null;
  /** El campo existe solo si se cumplen todas. */
  when: FieldCondition[];
};

export interface FieldCondition {
  key: string;
  values: unknown[];
  negate: boolean;
  /** Si no se cumple, basta con que se cumpla alguna de estas. */
  or: FieldCondition[];
}

/** Un tipo de nodo, tal como lo describe Rust (`engine/spec.rs`). */
export interface NodeSpec {
  type: string;
  label: string;
  description: string;
  icon: string;
  color: string;
  category: { label: string; icon: string };
  summary: string[];
  fields: NodeField[];
  /** Vacío si el nodo tiene una sola salida. */
  outputs: { id: string; label: string }[];
  /** El campo `cases` que añade una salida por cada caso, delante de `outputs`. */
  outputsFrom: string | null;
  /** El nodo se puede rellenar pegando un texto (`api.nodes.import`). */
  import: { label: string; placeholder: string; help: string; /** Copiar el nodo como ese texto (`api.nodes.export`). */ export: string } | null;
  /** El servicio con cuentas que usa, y en qué campo va la cuenta. */
  connector: { id: string; account: string } | null;
  /** Hace algo fuera de Flux (llama a una web, envía un mensaje): probarlo tiene efectos. */
  external: boolean;
  /** Un flujo puede empezar por él: no tiene entrada. */
  trigger: boolean;
  /** Ejecuta lo que cuelga de su salida `each` una vez por cada elemento de una lista. */
  repeats: boolean;
  /** Ajustes comunes a todos los nodos. */
  settings: NodeField[];
  /** La versión de este tipo de nodo: al cambiar lo que guarda, los nodos viejos se convierten al abrirlos. */
  version: number;
}

export interface ConnectorUse {
  name: string;
  path: string;
  accounts: string[];
}

export type NodeStatus = 'pending' | 'running' | 'success' | 'error' | 'cancelled' | 'skipped';

/** Qué recibió y qué devolvió un nodo, sin secretos y recortado. */
export interface NodeRunData {
  input: unknown;
  output: unknown;
  error: string | null;
}

export interface NodeExecutionEvent extends NodeRunData {
  workflow_id: string;
  /** `null` si se está probando el nodo suelto. */
  run_id: string | null;
  node_id: string;
  status: NodeStatus;
}

/** Cuántas vueltas lleva un nodo que repite. */
export interface NodeProgressEvent {
  workflow_id: string;
  run_id: string;
  node_id: string;
  done: number;
  total: number;
}

export interface WorkflowExecutionEvent {
  workflow_id: string;
  run_id: string;
  status: NodeStatus;
  /** El disparador por el que empezó, si no se ejecuta entero. */
  from: string | null;
  /** Quedan otras ejecuciones del mismo flujo en marcha o en espera. */
  others: boolean;
}

/** A qué se refiere un aviso. `nodeId`: el nodo que detuvo el flujo, si falló. */
export type NotificationTarget =
  | { kind: 'run'; path: string; runId: string; nodeId: string | null }
  | { kind: 'connector'; id: string };

export type WhatsAppAccountState =
  | 'stopped'
  | 'starting'
  | 'awaiting_qr'
  | 'connected'
  | 'reconnecting'
  | 'logged_out'
  | 'replaced'
  | 'blocked'
  | 'error';

export interface WhatsAppAccount {
  id: string;
  state: WhatsAppAccountState;
  /** Por qué está en este estado, en texto para el usuario. */
  reason: string | null;
  /** Desde cuándo (ms desde epoch). */
  since: number;
  qr: string | null;
  phone: string | null;
  name: string | null;
}

/** Un contacto (con `phone`) o un grupo. */
export interface WhatsAppChat {
  jid: string;
  name: string;
  phone?: string;
}

export interface Workspace {
  path: string;
  /** Por qué no se puede leer la carpeta. */
  error: string | null;
}

/** Un flujo del índice, con lo que se sabe de él sin abrirlo. */
export interface WorkflowSummary {
  name: string;
  path: string;
  workspace: string;
  lastStatus: RunStatus | null;
  lastRun: string | null;
  /** Empieza solo: por un horario, una carpeta o un mensaje. */
  active: boolean;
  /** Solo si tiene un horario activo. */
  nextRun: string | null;
}

/** Una línea de la consola. */
export interface LogLine {
  at: string;
  level: 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' | 'TRACE';
  message: string;
}

export interface NotificationConfig {
  desktopEnabled: boolean;
  onFlowSuccess: boolean;
  onFlowError: boolean;
  onSessionDisconnect: boolean;
  sound: boolean;
  quietHours: boolean;
  /** «HH:MM». Si `quietFrom` es más tarde que `quietTo`, el silencio cruza la medianoche. */
  quietFrom: string;
  quietTo: string;
  onlyWhenUnfocused: boolean;
}

/** Se usa en los nodos como `{{vars.key}}`. */
export interface GlobalVariable {
  key: string;
  /** Siempre vacío al leer una secreta. Al guardarla, vacío significa "sin cambios". */
  value: string;
  secret: boolean;
}

export type AiProvider = 'anthropic' | 'openrouter' | 'gemini' | 'local' | 'claudeCode';

/** Cuánto piensa el modelo antes de responder. Menos: más rápido y más barato. */
export type AiEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** El `claude` instalado en el equipo. */
export interface ClaudeCodeStatus {
  installed: boolean;
  version: string | null;
  loggedIn: boolean;
  /** `claude.ai` cuando usa la suscripción; otra cosa si usa una key de la API. */
  authMethod: string | null;
  subscription: string | null;
}

/** Un modelo, como lo cuenta Claude Code. */
export interface ClaudeCodeModel {
  value: string;
  displayName: string;
  description?: string;
  /** Lo deja aparte, en «More models». */
  overflow?: boolean;
  /** Sin él, no se puede elegir cuánto piensa. */
  supportedEffortLevels?: AiEffort[];
}

/** Una conversación guardada con el asistente, en la lista del flujo. */
export interface AiChatSummary {
  id: string;
  title: string;
  updatedAt: string;
}

/** Una conversación entera. `items` y `memory` los define la interfaz: Rust solo los guarda. */
export interface AiChat {
  id: string;
  workflowId: string;
  title: string;
  items: unknown[];
  memory: unknown | null;
}

/**
 * Cuánto permiso pide el asistente. `manual`: para todo lo que cambia o ejecuta algo; `edits`: cambia
 * el lienzo sin pedirlo, lo demás no; `auto`: no lo pide para nada.
 */
export type AiMode = 'manual' | 'edits' | 'auto';

/** El asistente de IA. Las keys no están aquí: van en el llavero (`api.ai`). */
export interface AiConfig {
  provider: AiProvider;
  /** El modelo elegido en cada proveedor. */
  models: Partial<Record<AiProvider, string>>;
  /** Dónde escucha Ollama o LM Studio. */
  localUrl: string;
  mode: AiMode;
  /** El esfuerzo elegido en cada proveedor que lo admite. Sin él, el de siempre del modelo. */
  effort: Partial<Record<AiProvider, AiEffort>>;
}

/** Con el id de su conector. */
export type GoogleService = 'gmail' | 'google-calendar' | 'google-sheets' | 'google-drive';

export interface GoogleAccount {
  email: string;
  /** Los que tiene activados. */
  services: GoogleService[];
  /** Google ya no acepta su permiso: hay que conectarla otra vez. */
  expired: boolean;
}

/** Las cuentas de Google. Los secretos van en el llavero. */
export interface GoogleConfig {
  /** La app que la persona creó en Google Cloud. Vacío si todavía no hay. */
  clientId: string;
  accounts: GoogleAccount[];
}

/** Cómo entra Flux en un servidor MCP. La clave o el permiso van en el llavero. */
/** `command`: un programa de este equipo que Flux lanza con `McpServer.command`. */
export type McpAccess = 'open' | 'key' | 'login' | 'command';

/** Lo que la persona decidió sobre una herramienta. Sin decidir, un agente pide permiso si puede cambiar algo. */
export type McpPermission = 'allow' | 'ask' | 'block';

export interface McpServer {
  name: string;
  url: string;
  access: McpAccess;
  /** Dónde va la clave, si tiene. */
  header: string;
  /** La orden que lo lanza, si es de este equipo. */
  command: string;
  /** Los nombres de sus variables de entorno; los valores están en el llavero. */
  env: string[];
  tools: Record<string, McpPermission>;
  /** Ya no acepta la clave o el permiso: hay que conectarlo otra vez. */
  expired: boolean;
}

/** Un parámetro de `main` en un nodo Script. `kind`: `text`, `number`, `integer`, `boolean`, `object`, `list` o `any`. */
export interface ScriptParam {
  name: string;
  kind: string;
  /** Tal como está escrito en el código. */
  default: string | null;
  required: boolean;
}

export interface McpTool {
  name: string;
  description: string;
  /** Puede cambiar algo, según el servidor. */
  acts: boolean;
  permission: McpPermission | null;
}

export interface NewMcpServer {
  name: string;
  url: string;
  /** Vacío: Authorization. */
  header: string;
  /** Vacío: sin clave, o con una cuenta si el servidor la pide. */
  key: string;
  /** Si no está vacía, Flux lo lanza en este equipo con esta orden y `url`, `header` y `key` no cuentan. */
  command: string;
  env: { key: string; value: string }[];
}

/** `user`: la persona entra en el navegador. `server`: con el ID y el secreto, sin nadie. */
export type OauthFlow = 'user' | 'server';

/** Un acceso de OAuth 2.0. Su secreto y su permiso están en el llavero. */
export interface OauthAccess {
  /** Con el que lo eligen los nodos. */
  name: string;
  flow: OauthFlow;
  /** La página donde la persona da permiso. */
  authUrl: string;
  tokenUrl: string;
  /** Vacía: la misma del token. */
  refreshUrl: string;
  clientId: string;
  scope: string;
  /** Dónde van el ID y el secreto: en `Authorization: Basic` o en el cuerpo. */
  send: 'header' | 'body';
  /** El navegador vuelve a `localhost` y no a `127.0.0.1`. */
  localhost: boolean;
  port: number;
  /** Parámetros propios del servicio: `audience=…&prompt=…`. */
  extra: string;
  /** Flux puede pedir otro token sin la persona. */
  renews: boolean;
  /** Ya no da permiso: hay que conectarlo otra vez. */
  expired: boolean;
}

export interface NewOauthAccess extends OauthAccess {
  /** Vacío deja el que había. */
  secret: string;
  /** Sustituye al que ya se llama así. */
  editing: boolean;
}

export interface AppConfig {
  isFirstTime: boolean;
  userName: string;
  avatarPath: string;
  runInBackground: boolean;
  /** Iniciar Flux con el sistema (necesario para que los crons corran con la app cerrada). */
  autostart: boolean;
  /** Zona horaria IANA por defecto para triggers cron (ej. "America/Bogota"). */
  timezone: string;
  notifications: NotificationConfig;
  variables: GlobalVariable[];
  workspaces: string[];
  /** La versión con la que se abrió Flux por última vez: si cambia, se enseñan sus notas. */
  lastVersion: string;
  ai: AiConfig;
  google: GoogleConfig;
  mcp: McpServer[];
  oauth: OauthAccess[];
}

/**
 * Cambios parciales de configuración. Workspaces, índice y variables no se
 * pueden modificar desde aquí a propósito (tienen sus propios comandos).
 */
export type ConfigPatch = Partial<
  Pick<
    AppConfig,
    | 'isFirstTime'
    | 'userName'
    | 'avatarPath'
    | 'runInBackground'
    | 'autostart'
    | 'timezone'
    | 'notifications'
    | 'lastVersion'
    | 'ai'
  >
>;

/** Estado del scheduler emitido en `workflow://scheduler-status`. */
export type SchedulerStatus = 'scheduled' | 'unscheduled' | 'expired' | 'completed';

/** Un flujo programado y activo. */
export interface Scheduled {
  workflowId: string;
  path: string | null;
  nextRun: string | null;
}

export interface ActiveWorkflows {
  executing: string[];
  scheduled: Scheduled[];
}


export type RunStatus = 'running' | 'success' | 'error' | 'cancelled' | 'interrupted';
export type RunTrigger = 'manual' | 'cron' | 'folder' | 'whatsapp' | 'google' | 'webhook' | 'workflow' | (string & {});

/** Una ejecución del historial (SQLite). */
export interface RunRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  workflowPath: string | null;
  trigger: RunTrigger;
  status: RunStatus;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
}

export interface NodeRunRecord extends NodeRunData {
  nodeId: string;
  /** Vacío en ejecuciones anteriores a guardarlo. */
  label: string;
  status: NodeStatus;
  startedAt: string | null;
  finishedAt: string | null;
}

/** Una vuelta de un nodo que está dentro de una repetición. */
export interface NodeRoundRecord extends NodeRunData {
  /** La posición en cada repetición que lo contiene, de fuera a dentro y desde 0. */
  round: number[];
  status: NodeStatus;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface RunDetail extends RunRecord {
  nodes: NodeRunRecord[];
}

/** Lo que un agente quiere hacer fuera de Flux y espera que la persona apruebe. */
export interface Approval {
  id: string;
  flow: string;
  agent: string;
  tool: string;
  /** Los nodos que actúan fuera, si no es solo la propia herramienta. */
  acts: string[];
  /** Lo que rellenó el agente. */
  input: Record<string, unknown> | null;
  /** Sin respuesta en este tiempo, cuenta como un no. */
  minutes: number;
}
