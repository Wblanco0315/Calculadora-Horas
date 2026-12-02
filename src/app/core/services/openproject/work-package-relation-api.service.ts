import { Injectable, inject } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { WorkPackageRelation } from '../../interfaces/openproject.interface';
import { OpenprojectService } from './openproject.service';

const MAX_RELATIONS = 200;

const REVERSE_RELATION_TYPE: Record<string, string> = {
  blocks: 'blocked',
  blocked: 'blocks',
  precedes: 'follows',
  follows: 'precedes',
  duplicates: 'duplicated',
  duplicated: 'duplicates',
  includes: 'partof',
  partof: 'includes',
  requires: 'required',
  required: 'requires',
};

function idFromHref(href: unknown): number | null {
  if (typeof href !== 'string') return null;
  const id = Number(href.split('/').pop());
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

interface WorkPackageSummary {
  subject: string;
  typeName: string | null;
  statusName: string | null;
  projectName: string | null;
}

function summaryOf(workPackage: any): WorkPackageSummary {
  const links = workPackage?._links ?? {};
  return {
    subject: String(workPackage?.subject ?? ''),
    typeName: links.type?.title ?? null,
    statusName: links.status?.title ?? null,
    projectName: links.project?.title ?? null,
  };
}

/** Related work packages: OpenProject relations plus the parent / child hierarchy. */
@Injectable({ providedIn: 'root' })
export class WorkPackageRelationApiService {
  private readonly openprojectService = inject(OpenprojectService);

  async getWorkPackageRelations(ticket: string): Promise<WorkPackageRelation[]> {
    const rawTicket = ticket.trim().replace(/^#/, '');
    const ticketId = Number(rawTicket);
    if (!Number.isSafeInteger(ticketId) || ticketId <= 0) return [];
    const token = this.openprojectService.getToken();
    if (!token) return [];
    const url = this.openprojectService.sanitizeUrl();

    if (this.openprojectService.isTauriApp()) {
      return invoke<WorkPackageRelation[]>('fetch_work_package_relations', {
        url,
        token,
        ticket: rawTicket,
      });
    }

    const headers = this.openprojectService.buildAuthHeaders(token);
    const getJson = async (endpoint: string): Promise<any> => {
      const response = await fetch(endpoint, { headers });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    };
    const queryWorkPackages = async (filters: unknown): Promise<any[]> => {
      const params = new URLSearchParams({ filters: JSON.stringify(filters), pageSize: String(MAX_RELATIONS) });
      const data = await getJson(`${url}/api/v3/work_packages?${params}`);
      return data?._embedded?.elements ?? [];
    };

    const involved = new URLSearchParams({
      filters: JSON.stringify([{ involved: { operator: '=', values: [rawTicket] } }]),
      pageSize: String(MAX_RELATIONS),
    });
    const [workPackage, relationData, children] = await Promise.all([
      getJson(`${url}/api/v3/work_packages/${rawTicket}`),
      getJson(`${url}/api/v3/relations?${involved}`),
      // Children are optional: older servers may reject the `parent` filter.
      queryWorkPackages([{ parent: { operator: '=', values: [rawTicket] } }]).catch(() => []),
    ]);

    const pending: Array<Omit<WorkPackageRelation, 'typeName' | 'statusName' | 'projectName'>> = [];
    const parentLink = workPackage?._links?.parent;
    const parentId = idFromHref(parentLink?.href);
    if (parentId) {
      pending.push({
        relationId: null,
        relationType: 'parent',
        workPackageId: parentId,
        subject: parentLink?.title ?? '',
        description: null,
      });
    }

    for (const relation of relationData?._embedded?.elements ?? []) {
      const links = relation?._links ?? {};
      const from = idFromHref(links.from?.href);
      const to = idFromHref(links.to?.href);
      const type = String(relation?.type ?? 'relates');
      let other: number | null = null;
      let otherLink: any = null;
      let seenType = type;
      if (from === ticketId && to) {
        other = to;
        otherLink = links.to;
      } else if (to === ticketId && from) {
        other = from;
        otherLink = links.from;
        seenType = relation?.reverseType ?? REVERSE_RELATION_TYPE[type] ?? type;
      }
      if (!other) continue;
      const description = typeof relation?.description === 'string' ? relation.description.trim() : '';
      pending.push({
        relationId: typeof relation?.id === 'number' ? relation.id : null,
        relationType: seenType,
        workPackageId: other,
        subject: otherLink?.title ?? '',
        description: description || null,
      });
    }

    // Subject, type, status and project of the related work packages in one request.
    const summaries = new Map<number, WorkPackageSummary>();
    const otherIds = [...new Set(pending.map((item) => String(item.workPackageId)))];
    if (otherIds.length > 0) {
      try {
        for (const element of await queryWorkPackages([{ id: { operator: '=', values: otherIds } }])) {
          if (typeof element?.id === 'number') summaries.set(element.id, summaryOf(element));
        }
      } catch {
        // Keep the link titles when the related work packages cannot be read.
      }
    }

    const relations: WorkPackageRelation[] = pending.map((item) => {
      const summary = summaries.get(item.workPackageId);
      return {
        ...item,
        subject: summary?.subject || item.subject,
        typeName: summary?.typeName ?? null,
        statusName: summary?.statusName ?? null,
        projectName: summary?.projectName ?? null,
      };
    });

    for (const child of children) {
      if (typeof child?.id !== 'number') continue;
      relations.push({
        relationId: null,
        relationType: 'child',
        workPackageId: child.id,
        ...summaryOf(child),
        description: null,
      });
    }

    return relations;
  }
}
