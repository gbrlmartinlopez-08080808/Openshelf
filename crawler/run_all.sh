#!/bin/sh
# Runs every crawler stage in order, logging to crawler/.cache/run.log. Safe to re-run: stages resume.
cd "$(dirname "$0")/.." || exit 1
for st in discover meta enrich images icons build; do
  echo "=== $st $(date +%T)" >> crawler/.cache/run.log
  python3 -W ignore crawler/crawl.py $st >> crawler/.cache/run.log 2>&1 || { echo "FAILED $st" >> crawler/.cache/run.log; exit 1; }
done
echo "=== ALL DONE $(date +%T)" >> crawler/.cache/run.log
