/** The latest entry model (schema version `LATEST`). Pages only see this shape. */

export type AspectType = "confidentiality" | "authentication";
export type Status = "supported" | "partial" | "planned" | "none" | "unknown" | "not-applicable";

export type Platform = "web" | "windows" | "macos" | "linux" | "ios" | "android" | "server" | "cli";

export interface Source {
  title?: string;
  url: string;
}

export interface HistoryEvent {
  version?: string;
  date?: string;
  note: string;
}

export interface Via {
  entry: string;
  version?: string;
}

export interface EndOfLife {
  date: string;
  note?: string;
  source: Source;
}

/** How post-quantum protection works when it is not a post-quantum algorithm. */
export type Mechanism = "pre-shared-key";

export interface Aspect {
  type: AspectType;
  status: Status;
  default?: boolean;
  since?: string;
  /** First version with opt-in support, when `since` is where it became the default. */
  opt_in_since?: string;
  since_date?: string;
  algorithms?: string[];
  conditions?: string;
  notes?: string;
  history?: HistoryEvent[];
  sources?: Source[];
  via?: Via;
  standards?: string[];
  mechanism?: Mechanism;
}

export interface Component {
  id: string;
  name: string;
  description?: string;
  platforms?: Platform[];
  /** Counts toward the headline. When no component sets it, all components count. */
  primary?: boolean;
  aspects: Aspect[];
}

export interface EntryData {
  schema_version: number;
  name: string;
  kind: string;
  vendor?: string;
  homepage?: string;
  summary?: string;
  warning?: string;
  part_of?: string;
  end_of_life?: EndOfLife;
  aliases?: string[];
  depends_on?: string[];
  last_verified?: string;
  /** Empty for a stub entry (the loader fills in [] when the file leaves it out). */
  components: Component[];
}

export interface Entry {
  slug: string;
  /** Path of the YAML file, relative to the repository root. */
  file: string;
  /** The schema_version the file declares, before migration. */
  sourceVersion: number;
  data: EntryData;
}
