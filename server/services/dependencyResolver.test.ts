import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { analyzeRepositoryDependencies } from './dependencyResolver.ts';

test('resolves JS ES imports, CommonJS require, literal dynamic imports, and re-exports', () => {
  const result = analyzeRepositoryDependencies({
    repositoryId: 'test-js',
    allRepoFilePaths: [
      'src/index.js',
      'src/utils.js',
      'src/services/index.js',
      'src/lazy.mjs',
      'src/reexport.js',
    ],
    skippedFilesCount: 0,
    sourceFiles: [
      {
        filePath: 'src/index.js',
        language: 'javascript',
        source: [
          'import { a } from "./utils";',
          'const svc = require("./services");',
          'async function load() { return import("./lazy.mjs"); }',
          'export { b } from "./reexport";',
        ].join('\n'),
      },
      { filePath: 'src/utils.js', language: 'javascript', source: 'export const a = 1;' },
      { filePath: 'src/services/index.js', language: 'javascript', source: 'module.exports = {};' },
      { filePath: 'src/lazy.mjs', language: 'javascript', source: 'export default 42;' },
      { filePath: 'src/reexport.js', language: 'javascript', source: 'export const b = 2;' },
    ],
  });

  assert.equal(result.edgeCount, 4);
  assert.equal(result.missingDependencyCount, 0);
  assert.equal(result.externalDependencyCount, 0);
  assert.deepEqual(
    result.edges.map((e) => [e.sourceFile, e.targetFile, e.importKinds]),
    [
      ['src/index.js', 'src/lazy.mjs', ['dynamic_import']],
      ['src/index.js', 'src/reexport.js', ['es_reexport']],
      ['src/index.js', 'src/services/index.js', ['commonjs_require']],
      ['src/index.js', 'src/utils.js', ['es_import']],
    ]
  );
});

test('aggregates multiple imports between the same source and target files without duplicates', () => {
  const result = analyzeRepositoryDependencies({
    repositoryId: 'test-agg',
    allRepoFilePaths: ['src/entry.js', 'src/shared.js'],
    skippedFilesCount: 0,
    sourceFiles: [
      {
        filePath: 'src/entry.js',
        language: 'javascript',
        source: [
          'import { alpha } from "./shared";',
          'const beta = require("./shared.js");',
          'const lazy = () => import("./shared");',
        ].join('\n'),
      },
      { filePath: 'src/shared.js', language: 'javascript', source: 'export const alpha = 1;' },
    ],
  });

  assert.equal(result.edgeCount, 1);
  const edge = result.edges[0];
  assert.equal(edge.sourceFile, 'src/entry.js');
  assert.equal(edge.targetFile, 'src/shared.js');
  assert.equal(edge.count, 3);
  assert.deepEqual(edge.importKinds, ['commonjs_require', 'dynamic_import', 'es_import']);
  assert.deepEqual(edge.specifiers, ['./shared', './shared.js']);
  assert.deepEqual(edge.lines, [1, 2, 3]);
});

test('separates external packages and stdlib from genuinely missing local imports', () => {
  const result = analyzeRepositoryDependencies({
    repositoryId: 'test-ext-missing',
    allRepoFilePaths: ['app.js', 'script.py'],
    skippedFilesCount: 0,
    sourceFiles: [
      {
        filePath: 'app.js',
        language: 'javascript',
        source: [
          'import fs from "node:fs";',
          'import express from "express";',
          'import { foo } from "@acme/sdk/client";',
          'import { missing } from "./does-not-exist";',
        ].join('\n'),
      },
      {
        filePath: 'script.py',
        language: 'python',
        source: [
          'import os',
          'import json',
          'import requests',
          'from .missing_local import helper',
        ].join('\n'),
      },
    ],
  });

  assert.equal(result.edgeCount, 0);
  assert.equal(result.externalDependencyCount, 6);
  assert.equal(result.missingDependencyCount, 2);

  const fsExt = result.externalDependencies.find((e) => e.specifier === 'node:fs');
  assert.equal(fsExt?.isStandardLibrary, true);

  const expressExt = result.externalDependencies.find((e) => e.specifier === 'express');
  assert.equal(expressExt?.isStandardLibrary, false);

  const scopedExt = result.externalDependencies.find((e) => e.specifier === '@acme/sdk/client');
  assert.equal(scopedExt?.packageName, '@acme/sdk');
  assert.equal(scopedExt?.isStandardLibrary, false);

  const osExt = result.externalDependencies.find((e) => e.specifier === 'os');
  assert.equal(osExt?.isStandardLibrary, true);

  const reqExt = result.externalDependencies.find((e) => e.specifier === 'requests');
  assert.equal(reqExt?.isStandardLibrary, false);

  assert.deepEqual(
    result.missingDependencies.map((m) => [m.sourceFile, m.specifier, m.reason]),
    [
      ['app.js', './does-not-exist', 'missing_local_target'],
      ['script.py', '.missing_local', 'missing_local_target'],
    ]
  );
});

test('handles circular dependencies cleanly in both JavaScript and Python', () => {
  const result = analyzeRepositoryDependencies({
    repositoryId: 'test-circular',
    allRepoFilePaths: ['a.js', 'b.js', 'pkg/x.py', 'pkg/y.py'],
    skippedFilesCount: 0,
    sourceFiles: [
      { filePath: 'a.js', language: 'javascript', source: 'import "./b";' },
      { filePath: 'b.js', language: 'javascript', source: 'import "./a";' },
      { filePath: 'pkg/x.py', language: 'python', source: 'from . import y' },
      { filePath: 'pkg/y.py', language: 'python', source: 'from . import x' },
    ],
  });

  assert.equal(result.edgeCount, 4);
  assert.equal(result.missingDependencyCount, 0);
  const nodeA = result.nodes.find((n) => n.filePath === 'a.js');
  assert.equal(nodeA?.incomingCount, 1);
  assert.equal(nodeA?.outgoingCount, 1);
});

test('resolves Python relative imports across sibling and parent packages', () => {
  const result = analyzeRepositoryDependencies({
    repositoryId: 'test-py-rel',
    allRepoFilePaths: [
      'pkg/__init__.py',
      'pkg/sibling.py',
      'pkg/sub/worker.py',
      'shared/utils.py',
    ],
    skippedFilesCount: 0,
    sourceFiles: [
      {
        filePath: 'pkg/sub/worker.py',
        language: 'python',
        source: [
          'from .. import sibling',
          'from ...shared.utils import clean',
        ].join('\n'),
      },
      { filePath: 'pkg/sibling.py', language: 'python', source: '' },
      { filePath: 'shared/utils.py', language: 'python', source: 'def clean(): pass' },
    ],
  });

  assert.equal(result.edgeCount, 2);
  assert.equal(result.missingDependencyCount, 0);
  assert.deepEqual(
    result.edges.map((e) => [e.sourceFile, e.targetFile]),
    [
      ['pkg/sub/worker.py', 'pkg/sibling.py'],
      ['pkg/sub/worker.py', 'shared/utils.py'],
    ]
  );
});

test('rejects unsafe paths and traversal outside repository boundary', () => {
  const fakeRepoRoot = path.resolve('/tmp/codecompass-boundary-test');
  const result = analyzeRepositoryDependencies({
    repositoryId: 'test-boundary',
    repoRootAbs: fakeRepoRoot,
    allRepoFilePaths: ['src/index.js', 'pkg/mod.py'],
    skippedFilesCount: 0,
    sourceFiles: [
      {
        filePath: 'src/index.js',
        language: 'javascript',
        source: [
          'const a = require("../../etc/passwd");',
          'import "/etc/shadow";',
          'const b = require("C:\\\\secret\\\\key");',
        ].join('\n'),
      },
      {
        filePath: 'pkg/mod.py',
        language: 'python',
        source: 'from ...outside import secret',
      },
    ],
  });

  assert.equal(result.edgeCount, 0);
  assert.equal(result.missingDependencyCount, 4);
  for (const missing of result.missingDependencies) {
    assert.equal(missing.reason, 'outside_repository_boundary');
  }
});
