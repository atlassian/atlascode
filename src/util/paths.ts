/** True if `child` is `parent` or inside it, so `/repo-web/a` is not inside `/repo`. */
export function isSameOrInside(child: string, parent: string, separator: string = '/'): boolean {
    const prefix = parent.endsWith(separator) ? parent : parent + separator;
    return child === parent || child.startsWith(prefix);
}
