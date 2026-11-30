export type PageQuery = {
    page: number;
    pageSize: number;
    search?: string;
    sortOrder: 'asc' | 'desc';
};
export function pageResult<T>(items: T[], total: number, query: PageQuery) {
    const hasMore = query.page * query.pageSize < total;
    return {
        items,
        total,
        page: query.page,
        pageSize: query.pageSize,
        hasMore,
        ...(hasMore ? { nextPage: query.page + 1 } : {}),
    };
}
