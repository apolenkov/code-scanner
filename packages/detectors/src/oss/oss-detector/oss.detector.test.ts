import { describe } from "vitest";

import {
  fio_roster_and_admitted_dense_input_t1,
  fio_roster_and_admitted_dense_input_t2,
  in_process_fio_t1,
  in_process_fio_t2,
  in_process_fio_t3,
  in_process_fio_t4,
} from "./oss-detector-test/helper-1.fixture.js";
import {
  createossdetector___fio_task_timeout_t1,
  createossdetector___fio_task_timeout_t2,
  createossdetector___fio_task_timeout_t3,
  createossdetector___gitleaks_staging_encoding_t1,
  createossdetector___gitleaks_staging_encoding_t2,
  in_process_fio_t5,
  in_process_fio_t6,
  in_process_fio_t7,
  in_process_fio_t8,
} from "./oss-detector-test/helper-2.fixture.js";

describe("FIO roster and admitted dense input", () => {
  fio_roster_and_admitted_dense_input_t1();

  fio_roster_and_admitted_dense_input_t2();
});

describe("createOssDetector (in-process fio, workerCount=0)", () => {
  in_process_fio_t1();

  in_process_fio_t2();

  in_process_fio_t3();

  in_process_fio_t4();

  in_process_fio_t5();

  in_process_fio_t6();

  in_process_fio_t7();

  in_process_fio_t8();
});

describe("createOssDetector — fio task timeout", () => {
  createossdetector___fio_task_timeout_t1();

  createossdetector___fio_task_timeout_t2();

  createossdetector___fio_task_timeout_t3();
});

describe("createOssDetector — gitleaks staging encoding", () => {
  createossdetector___gitleaks_staging_encoding_t1();

  createossdetector___gitleaks_staging_encoding_t2();
});
