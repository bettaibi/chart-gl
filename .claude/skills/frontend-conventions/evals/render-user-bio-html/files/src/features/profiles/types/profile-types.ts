export interface Profile {
  id: string;
  displayName: string;
  /** HTML produced by the rich text editor. */
  bioHtml: string;
  /** Free text typed by the user. */
  websiteUrl: string | null;
}
