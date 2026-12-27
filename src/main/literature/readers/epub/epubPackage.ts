import type { LiteratureMetadata } from '../../../../shared/types/Literature'
import { joinedAuthors, metadataValue, yearValue } from '../metadataText'
import { LiteratureFileError } from '../types'
import { MAX_SPINE_ITEMS } from './limits'
import { parseXml, resolveHref } from './epubXml'

/** The container file and the package document of an EPUB 2 or 3. */

const PACKAGE_TYPE = 'application/oebps-package+xml'
const NCX_TYPE = 'application/x-dtbncx+xml'
/** Titles, creators and dates kept from one package. */
const MAX_METADATA_ENTRIES = 100

export interface EpubMetadataEntry {
  id: string | undefined
  /** `opf:role` of a creator. */
  role: string | undefined
  /** `opf:event` of a date. */
  event: string | undefined
  text: string
}

export interface EpubPackage {
  titles: EpubMetadataEntry[]
  creators: EpubMetadataEntry[]
  dates: EpubMetadataEntry[]
  /** `<meta refines>` of EPUB 3, by `refinement(id, property)`. */
  refinements: Map<string, string>
  /** Different documents in reading order, including `linear="no"`. */
  spine: string[]
  navPath: string | null
  ncxPath: string | null
}

const refinement = (id: string, property: string): string => `${id}\n${property}`

/** The path of the package document, or null. */
export async function readContainer(xml: string, signal?: AbortSignal): Promise<string | null> {
  let path: string | null = null
  await parseXml(
    xml,
    {
      open(name, attributes) {
        const type = attributes['media-type']
        if (name !== 'rootfile' || path !== null || (type && type !== PACKAGE_TYPE)) return
        path = resolveHref('', attributes['full-path'] ?? '')?.path ?? null
      }
    },
    signal
  )
  return path
}

interface ManifestItem {
  path: string
  mediaType: string | undefined
  properties: string[]
}

export async function readPackage(
  xml: string,
  packagePath: string,
  signal?: AbortSignal
): Promise<EpubPackage> {
  const titles: EpubMetadataEntry[] = []
  const creators: EpubMetadataEntry[] = []
  const dates: EpubMetadataEntry[] = []
  const refinements = new Map<string, string>()
  const manifest = new Map<string, ManifestItem>()
  const itemrefs: string[] = []
  let ncxId: string | undefined

  let inMetadata = false
  /** The metadata element whose text is being collected. */
  let current: { name: string; text: string; done(text: string): void } | null = null

  const collect = (
    list: EpubMetadataEntry[],
    name: string,
    attributes: Record<string, string>
  ): void => {
    const entry = {
      id: attributes.id,
      role: attributes['opf:role'] ?? attributes.role,
      event: attributes['opf:event'] ?? attributes.event,
      text: ''
    }
    current = {
      name,
      text: '',
      done(text) {
        if (list.length < MAX_METADATA_ENTRIES) list.push({ ...entry, text })
      }
    }
  }

  await parseXml(
    xml,
    {
      open(name, attributes) {
        if (name === 'metadata') {
          inMetadata = true
        } else if (inMetadata && name === 'title') {
          collect(titles, name, attributes)
        } else if (inMetadata && name === 'creator') {
          collect(creators, name, attributes)
        } else if (inMetadata && name === 'date') {
          collect(dates, name, attributes)
        } else if (inMetadata && name === 'meta' && attributes.refines && attributes.property) {
          const key = refinement(attributes.refines.replace(/^#/, ''), attributes.property)
          current = {
            name,
            text: '',
            done(text) {
              if (!refinements.has(key)) refinements.set(key, text.trim())
            }
          }
        } else if (name === 'item' && attributes.id && attributes.href) {
          const path = resolveHref(packagePath, attributes.href)?.path
          if (path === undefined) return
          manifest.set(attributes.id, {
            path,
            mediaType: attributes['media-type'],
            properties: (attributes.properties ?? '').split(/\s+/)
          })
        } else if (name === 'spine') {
          ncxId = attributes.toc
        } else if (name === 'itemref' && attributes.idref) {
          itemrefs.push(attributes.idref)
        }
      },
      text(text) {
        if (current) current.text += text
      },
      close(name) {
        if (name === 'metadata') inMetadata = false
        if (current?.name !== name) return
        current.done(current.text)
        current = null
      }
    },
    signal
  )

  const spine = new Set<string>()
  for (const idref of itemrefs) {
    const item = manifest.get(idref)
    if (item) spine.add(item.path)
  }
  if (spine.size > MAX_SPINE_ITEMS) throw new LiteratureFileError('damaged')

  const items = [...manifest.values()]
  const ncx =
    (ncxId ? manifest.get(ncxId) : undefined) ?? items.find((item) => item.mediaType === NCX_TYPE)
  return {
    titles,
    creators,
    dates,
    refinements,
    spine: [...spine],
    navPath: items.find((item) => item.properties.includes('nav'))?.path ?? null,
    ncxPath: ncx?.path ?? null
  }
}

export function epubMetadata(book: EpubPackage): LiteratureMetadata {
  const refined = (entry: EpubMetadataEntry, property: string): string | undefined =>
    entry.id ? book.refinements.get(refinement(entry.id, property)) : undefined

  const title =
    book.titles.find((entry) => refined(entry, 'title-type') === 'main') ?? book.titles[0]
  const named = book.creators.filter((entry) => (entry.role ?? refined(entry, 'role')) === 'aut')
  const date =
    book.dates.find((entry) => entry.event === 'publication') ??
    book.dates.find((entry) => !entry.event)

  return {
    title: metadataValue(title?.text),
    author: joinedAuthors((named.length > 0 ? named : book.creators).map((entry) => entry.text)),
    year: yearValue(date?.text)
  }
}
