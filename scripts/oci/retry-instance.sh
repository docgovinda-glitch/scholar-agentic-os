#!/usr/bin/env bash
# Capacity retry for the Oracle Cloud always-free ARM shape (VM.Standard.A1.Flex).
#
# "Out of host capacity" is the one-time lottery of creating an always-free ARM
# instance: each attempt is free, safe and creates nothing when it fails, so
# this script simply re-attempts on a loop until one lands.
#
# RUNS ON YOUR OWN MACHINE, against YOUR OCI account. It needs the OCI CLI
# installed and configured (https://docs.oracle.com/iaas/Content/API/SDKDocs/cliinstall.htm
# — `oci setup config`); your OCI credentials never leave your laptop.
#
# Fill in the five OCIDs below (from the console: Profile -> Tenancy, and the
# VCN/subnet of your chosen home region), then:
#   bash scripts/oci/retry-instance.sh
#
# Tip: the smaller the shape, the easier the catch — 2 OCPUs / 12 GB is plenty
# for Ask Scholar and lands far faster than the 4/24 maximum.

COMPARTMENT_OCID="${COMPARTMENT_OCID:?set COMPARTMENT_OCID first}"
SUBNET_OCID="${SUBNET_OCID:?set SUBNET_OCID first}"
IMAGE_OCID="${IMAGE_OCID:?set IMAGE_OCID first}"       # Canonical Ubuntu 22.04 aarch64
SSH_PUBLIC_KEY="${SSH_PUBLIC_KEY:?set SSH_PUBLIC_KEY (file path) first}"
SHAPE_OCPUS="${SHAPE_OCPUS:-2}"
SHAPE_MEM_GB="${SHAPE_MEM_GB:-12}"
SLEEP_SECS="${SLEEP_SECS:-60}"

echo "retrying every ${SLEEP_SECS}s until capacity lands — Ctrl-C to stop; attempts are free"
attempt=1
while true; do
  set +e
  out=$(oci compute instance launch \
    --compartment-id "$COMPARTMENT_OCID" \
    --availability-domain "${AVAILABILITY_DOMAIN:?set AVAILABILITY_DOMAIN first}" \
    --shape "VM.Standard.A1.Flex" \
    --shape-config "{\"ocpus\": ${SHAPE_OCPUS}, \"memoryInGBs\": ${SHAPE_MEM_GB}}" \
    --image-id "$IMAGE_OCID" \
    --subnet-id "$SUBNET_OCID" \
    --assign-public-ip true \
    --ssh-authorized-keys-file "$SSH_PUBLIC_KEY" \
    --display-name "askscholar" 2>&1)
  status=$?
  set -e
  if [ "$status" -eq 0 ]; then
    echo "SUCCESS after $attempt attempt(s):"
    echo "$out" | grep -E '"id"|"display-name"' || echo "$out"
    exit 0
  fi
  case "$out" in
    *"Out of host capacity"*)
      echo "attempt $attempt: out of host capacity, retrying in ${SLEEP_SECS}s" ;;
    *)
      echo "attempt $attempt failed for a different reason — stopping so you can read it:"
      echo "$out"; exit 1 ;;
  esac
  attempt=$((attempt + 1))
  sleep "$SLEEP_SECS"
done
