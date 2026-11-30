import { Injectable } from '@nestjs/common';

export type SerializedPermissionSnapshot = {
    isActive: boolean;
    isSuperAdmin: boolean;
    permissions: string[];
};

export type CompiledPermissionSnapshot = SerializedPermissionSnapshot;

@Injectable()
export class PermissionMatcherService {
    compileSnapshot(
        snapshot: SerializedPermissionSnapshot,
    ): CompiledPermissionSnapshot {
        return snapshot;
    }

    hasPermission(
        snapshot: CompiledPermissionSnapshot,
        permission: string,
    ): boolean {
        if (snapshot.isSuperAdmin) {
            return true;
        }
        return snapshot.permissions.includes(permission);
    }
}
