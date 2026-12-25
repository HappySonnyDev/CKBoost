"use client";

import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import React from "react";


interface LoadingStateProps {
  message?: string;
}

export function LoadingState({ message = "Loading protocol data..." }: LoadingStateProps) {
  return <LoadingSkeleton label={message} lines={5} />;
}
