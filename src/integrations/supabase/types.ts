export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "12.2.3"
  }
  public: {
    Tables: {
      allowed_emails: {
        Row: {
          created_at: string
          email: string
          note: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          note?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          note?: string | null
        }
        Relationships: []
      }
      aws_connections: {
        Row: {
          account_id: string | null
          created_at: string
          error: string | null
          external_id: string
          id: string
          region: string
          role_arn: string | null
          status: string
          updated_at: string
          user_id: string
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          account_id?: string | null
          created_at?: string
          error?: string | null
          external_id: string
          id?: string
          region?: string
          role_arn?: string | null
          status?: string
          updated_at?: string
          user_id: string
          verified_at?: string | null
        }
        Update: {
          account_id?: string | null
          created_at?: string
          error?: string | null
          external_id?: string
          id?: string
          region?: string
          role_arn?: string | null
          status?: string
          updated_at?: string
          user_id?: string
          verified_at?: string | null
        }
        Relationships: []
      }
      deployments: {
        Row: {
          attempt_number: number
          aws_connection_id: string | null
          branch: string | null
          created_at: string | null
          deployed_url: string | null
          generated_sst_config: string | null
          id: string
          job_type: string
          logs: string | null
          outputs: Json | null
          repo_url: string | null
          stage: string | null
          status: string | null
          updated_at: string | null
          user_id: string | null
          validation_error: string | null
        }
        ComputedFields: never
        Insert: {
          attempt_number?: number
          aws_connection_id?: string | null
          branch?: string | null
          created_at?: string | null
          deployed_url?: string | null
          generated_sst_config?: string | null
          id?: string
          job_type?: string
          logs?: string | null
          outputs?: Json | null
          repo_url?: string | null
          stage?: string | null
          status?: string | null
          updated_at?: string | null
          user_id?: string | null
          validation_error?: string | null
        }
        Update: {
          attempt_number?: number
          aws_connection_id?: string | null
          branch?: string | null
          created_at?: string | null
          deployed_url?: string | null
          generated_sst_config?: string | null
          id?: string
          job_type?: string
          logs?: string | null
          outputs?: Json | null
          repo_url?: string | null
          stage?: string | null
          status?: string | null
          updated_at?: string | null
          user_id?: string | null
          validation_error?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "deployments_aws_connection_id_fkey"
            columns: ["aws_connection_id"]
            isOneToOne: false
            referencedRelation: "aws_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      knowledge_articles: {
        Row: {
          body: string
          confidence: number
          created_at: string
          framework_tags: string[]
          id: string
          merged_into: string | null
          slug: string
          status: string
          title: string
          topic_tags: string[]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          body: string
          confidence?: number
          created_at?: string
          framework_tags?: string[]
          id?: string
          merged_into?: string | null
          slug: string
          status?: string
          title: string
          topic_tags?: string[]
          updated_at?: string
        }
        Update: {
          body?: string
          confidence?: number
          created_at?: string
          framework_tags?: string[]
          id?: string
          merged_into?: string | null
          slug?: string
          status?: string
          title?: string
          topic_tags?: string[]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "knowledge_articles_merged_into_fkey"
            columns: ["merged_into"]
            isOneToOne: false
            referencedRelation: "knowledge_articles"
            referencedColumns: ["id"]
          },
        ]
      }
      knowledge_entries: {
        Row: {
          action: string
          article_id: string | null
          created_at: string
          deployment_id: string | null
          id: string
          librarian_reasoning: string | null
          raw_signal: string
          source_type: string
        }
        ComputedFields: never
        Insert: {
          action: string
          article_id?: string | null
          created_at?: string
          deployment_id?: string | null
          id?: string
          librarian_reasoning?: string | null
          raw_signal: string
          source_type: string
        }
        Update: {
          action?: string
          article_id?: string | null
          created_at?: string
          deployment_id?: string | null
          id?: string
          librarian_reasoning?: string | null
          raw_signal?: string
          source_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "knowledge_entries_article_id_fkey"
            columns: ["article_id"]
            isOneToOne: false
            referencedRelation: "knowledge_articles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "knowledge_entries_deployment_id_fkey"
            columns: ["deployment_id"]
            isOneToOne: false
            referencedRelation: "deployments"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          id: string
          username: string | null
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          created_at?: string
          id: string
          username?: string | null
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          id?: string
          username?: string | null
        }
        Relationships: []
      }
      projects: {
        Row: {
          branch_name: string | null
          created_at: string
          deployed_url: string | null
          description: string | null
          git_provider: string
          github_repo_id: string | null
          github_repo_url: string | null
          id: string
          is_deployed: boolean | null
          name: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          branch_name?: string | null
          created_at?: string
          deployed_url?: string | null
          description?: string | null
          git_provider?: string
          github_repo_id?: string | null
          github_repo_url?: string | null
          id?: string
          is_deployed?: boolean | null
          name: string
          updated_at?: string
          user_id: string
        }
        Update: {
          branch_name?: string | null
          created_at?: string
          deployed_url?: string | null
          description?: string | null
          git_provider?: string
          github_repo_id?: string | null
          github_repo_url?: string | null
          id?: string
          is_deployed?: boolean | null
          name?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      wizard_conversations: {
        Row: {
          created_at: string
          id: string
          latest_iam_policy: string | null
          latest_sst_config: string | null
          latest_suggested_changes: string | null
          messages: NonNullable<Json>
          project_id: string
          repo_analysis: Json | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          latest_iam_policy?: string | null
          latest_sst_config?: string | null
          latest_suggested_changes?: string | null
          messages?: NonNullable<Json>
          project_id: string
          repo_analysis?: Json | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          latest_iam_policy?: string | null
          latest_sst_config?: string | null
          latest_suggested_changes?: string | null
          messages?: NonNullable<Json>
          project_id?: string
          repo_analysis?: Json | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "wizard_conversations_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      hook_before_user_created: { Args: { event: Json }; Returns: Json }
      is_current_user_allowed: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      is_email_allowed: { Args: { check_email: string }; Returns: boolean }
      prune_deployments: { Args: Record<PropertyKey, never>; Returns: number }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
