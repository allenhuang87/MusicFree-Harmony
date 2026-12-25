/**
 * AppUpdate 单测（鸿蒙分支）：鸿蒙版没有配置发布清单，检查更新不应发出任何请求，
 * 结果是 unsupported —— 既不是「已最新」，也不是「检查失败」
 *
 * 与 index.test.ts 分开成文件：那边把 @/infra/device 固定模拟为安卓，同一文件内无法切换平台
 */
jest.mock('@/infra/device', () => ({ appVersion: '1.0.0', os: 'harmony' }));
jest.mock('@/infra/storage', () => ({
    getOrCreateMMKV: jest.fn(() => ({})),
    getObject: jest.fn(),
    setObject: jest.fn(() => true),
}));
jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock('compare-versions', () => ({
    compareVersions: jest.fn(),
    validateStrict: jest.fn(),
}));

import axios from 'axios';

import { AppUpdate } from '.';

const mockedGet = axios.get as jest.MockedFunction<typeof axios.get>;

describe('AppUpdate（鸿蒙：未配置发布清单）', () => {
    beforeEach(() => {
        mockedGet.mockClear();
    });

    it('检查更新不发任何请求，结果为 unsupported', async () => {
        const result = await new AppUpdate().check();

        expect(result).toEqual({ kind: 'unsupported' });
        expect(mockedGet).not.toHaveBeenCalled();
    });

    it('定时检查同样不发请求', async () => {
        const result = await new AppUpdate().checkIfDue();

        expect(result).toEqual({ kind: 'unsupported' });
        expect(mockedGet).not.toHaveBeenCalled();
    });

    it('不把「未提供」说成失败或已最新', async () => {
        const result = await new AppUpdate().check();

        expect(result.kind).not.toBe('failed');
        expect(result.kind).not.toBe('upToDate');
        expect(result.kind).not.toBe('available');
    });
});
